package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const controlPath = "/v1/host/control"
const maxControlBytes = 8 << 20

// The upstream owns authentication, host proofs, leases and device credentials.
// We only authorize the *kind* of host control message, never its contents.
func allowed(kind string, locked bool) bool {
	switch kind {
	case "host-hello", "host-challenge-ack", "pong", "auth-refresh", "device-credential-install-status", "device-resume-confirm", "device-revoke":
		return true
	case "invite-create", "device-credential-install":
		return !locked
	default:
		return false
	}
}

func guardFrame(data []byte, locked bool) (bool, string) {
	var msg map[string]json.RawMessage
	if json.Unmarshal(data, &msg) != nil {
		return false, ""
	}
	var kind, reqID string
	if json.Unmarshal(msg["type"], &kind) != nil {
		return false, ""
	}
	_ = json.Unmarshal(msg["reqId"], &reqID)
	return allowed(kind, locked), reqID
}

func publicRoute(r *http.Request) bool {
	if r.URL.RawPath != "" || r.URL.RawQuery != "" || r.URL.ForceQuery {
		return false
	}
	p := r.URL.Path
	switch p {
	case "/health", "/ready", "/v1/regions":
		return r.Method == http.MethodGet
	case "/v1/assign", "/v1/resolve":
		return r.Method == http.MethodPost
	case controlPath:
		return r.Method == http.MethodGet && websocket.IsWebSocketUpgrade(r)
	}
	for _, prefix := range []string{"/v1/connect/", "/v1/host/data/"} {
		if strings.HasPrefix(p, prefix) {
			suffix := strings.TrimPrefix(p, prefix)
			return suffix != "" && !strings.Contains(suffix, "/") && r.Method == http.MethodGet && websocket.IsWebSocketUpgrade(r)
		}
	}
	return false
}

type writer struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (w *writer) message(t int, data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	_ = w.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return w.conn.WriteMessage(t, data)
}
func (w *writer) control(t int, data []byte) error {
	return w.conn.WriteControl(t, data, time.Now().Add(5*time.Second))
}

func controlProxy(w http.ResponseWriter, r *http.Request, upstream *url.URL, locked func() bool) {
	target := *upstream
	target.Scheme = "ws"
	target.Path = controlPath
	header := r.Header.Clone()
	for _, k := range []string{"Connection", "Upgrade", "Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Extensions", "Sec-WebSocket-Protocol", "Proxy-Connection", "Proxy-Authorization", "Transfer-Encoding", "Content-Length"} {
		header.Del(k)
	}
	// Match Go's normal reverse-proxy forwarding chain for upstream admission accounting.
	if ip, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		chain := strings.Join(header.Values("X-Forwarded-For"), ", ")
		if chain != "" {
			chain += ", "
		}
		header.Set("X-Forwarded-For", chain+ip)
	}
	dialer := websocket.Dialer{HandshakeTimeout: 8 * time.Second, Subprotocols: websocket.Subprotocols(r)}
	backend, resp, err := dialer.DialContext(r.Context(), target.String(), header)
	if err != nil {
		if resp != nil {
			defer resp.Body.Close()
			http.Error(w, http.StatusText(resp.StatusCode), resp.StatusCode)
		} else {
			http.Error(w, "relay unavailable", 502)
		}
		return
	}
	defer backend.Close()
	upgrader := websocket.Upgrader{HandshakeTimeout: 8 * time.Second, CheckOrigin: func(*http.Request) bool { return true }}
	if proto := backend.Subprotocol(); proto != "" {
		upgrader.Subprotocols = []string{proto}
	}
	client, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer client.Close()
	client.SetReadLimit(maxControlBytes)
	backend.SetReadLimit(maxControlBytes)
	cw, bw := &writer{conn: client}, &writer{conn: backend}
	// Preserve control-frame behavior rather than locally answering upstream pings.
	client.SetPingHandler(func(s string) error { return bw.control(websocket.PingMessage, []byte(s)) })
	backend.SetPingHandler(func(s string) error { return cw.control(websocket.PingMessage, []byte(s)) })
	client.SetPongHandler(func(s string) error { return bw.control(websocket.PongMessage, []byte(s)) })
	backend.SetPongHandler(func(s string) error { return cw.control(websocket.PongMessage, []byte(s)) })
	client.SetCloseHandler(func(code int, text string) error {
		return bw.control(websocket.CloseMessage, websocket.FormatCloseMessage(code, text))
	})
	backend.SetCloseHandler(func(code int, text string) error {
		return cw.control(websocket.CloseMessage, websocket.FormatCloseMessage(code, text))
	})
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer client.Close()
		for {
			t, b, e := backend.ReadMessage()
			if e != nil {
				return
			}
			if cw.message(t, b) != nil {
				return
			}
		}
	}()
	for {
		t, b, e := client.ReadMessage()
		if e != nil {
			break
		}
		if t != websocket.TextMessage {
			_ = cw.control(websocket.CloseMessage, websocket.FormatCloseMessage(1008, "invalid control frame"))
			break
		}
		ok, id := guardFrame(b, locked())
		if !ok {
			if id == "" {
				_ = cw.control(websocket.CloseMessage, websocket.FormatCloseMessage(1008, "control message denied"))
				break
			}
			reply, _ := json.Marshal(map[string]string{"type": "control-error", "reqId": id, "code": "local_enrollment_locked"})
			if cw.message(websocket.TextMessage, reply) != nil {
				break
			}
			continue
		}
		if bw.message(t, b) != nil {
			break
		}
	}
	_ = backend.Close()
	<-done
}

func handler(upstream *url.URL, locked func() bool) http.Handler {
	proxy := httputil.NewSingleHostReverseProxy(upstream)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !publicRoute(r) {
			http.Error(w, "not found", 404)
			return
		}
		if r.URL.Path == controlPath {
			controlProxy(w, r, upstream, locked)
			return
		}
		proxy.ServeHTTP(w, r)
	})
}

func main() {
	target := os.Getenv("RELAY_UPSTREAM")
	if target == "" {
		target = "http://relay:8080"
	}
	upstream, e := url.Parse(target)
	if e != nil || upstream.Scheme != "http" || upstream.Host == "" || upstream.Path != "" || upstream.RawQuery != "" || upstream.User != nil {
		log.Fatal("invalid RELAY_UPSTREAM")
	}
	deadline := time.Time{}
	if value := os.Getenv("ENROLLMENT_UNTIL"); value != "" {
		deadline, e = time.Parse(time.RFC3339, value)
		if e != nil {
			log.Fatal("invalid ENROLLMENT_UNTIL")
		}
	}
	locked := func() bool { return !time.Now().Before(deadline) }
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	log.Printf("relay guard listening %s (enrollment locked=%t)", addr, locked())
	server := &http.Server{Addr: addr, Handler: handler(upstream, locked), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	if err := server.ListenAndServe(); err != nil {
		log.Fatal(fmt.Errorf("guard: %w", err))
	}
}
