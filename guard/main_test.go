package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestFrames(t *testing.T) {
	for _, kind := range []string{"host-hello", "host-challenge-ack", "pong", "auth-refresh", "device-credential-install-status", "device-resume-confirm", "device-revoke"} {
		if !allowed(kind, true) {
			t.Fatal(kind)
		}
	}
	for _, kind := range []string{"invite-create", "device-credential-install", "future-pairing", "INVITE-CREATE", ""} {
		if allowed(kind, true) {
			t.Fatal(kind)
		}
	}
	if !allowed("invite-create", false) || !allowed("device-credential-install", false) || allowed("future-pairing", false) {
		t.Fatal("maintenance mode")
	}
	for _, raw := range []string{`{"Type":"pong"}`, `{"type":"pong","type":"device-credential-install"}`, `null`, `[]`, `{"type":42}`, `{"type":"pong"} trailing`} {
		if ok, _ := guardFrame([]byte(raw), true); ok {
			t.Fatalf("unexpected allowed: %s", raw)
		}
	}
}
func TestRoutes(t *testing.T) {
	for _, path := range []string{"/v1/admin/drain", "/v1/new-pair", "/v1/host%2fcontrol", "/v1/host/control/", "/v1/host/data/../control", "/v1/host/control?x=1"} {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Upgrade", "websocket")
		r.Header.Set("Connection", "Upgrade")
		if publicRoute(r) {
			t.Fatal(path)
		}
	}
	for _, path := range []string{"/v1/host/control", "/v1/connect/host123", "/v1/host/data/conn123"} {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Upgrade", "websocket")
		r.Header.Set("Connection", "Upgrade")
		if !publicRoute(r) {
			t.Fatal(path)
		}
	}
}
func TestWebSocket(t *testing.T) {
	for _, locked := range []bool{true, false} {
		name := "open"
		if locked {
			name = "locked"
		}
		t.Run(name, func(t *testing.T) {
			received := make(chan string, 20)
			up := websocket.Upgrader{}
			backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/health" {
					w.Write([]byte(`{"ok":true}`))
					return
				}
				if r.Header.Get("Authorization") != "Bearer test" || r.Header.Get("X-Orca-Test") != "retained" {
					http.Error(w, "missing headers", 401)
					return
				}
				c, e := up.Upgrade(w, r, nil)
				if e != nil {
					return
				}
				defer c.Close()
				for {
					typ, b, e := c.ReadMessage()
					if e != nil {
						return
					}
					received <- string(b)
					if c.WriteMessage(typ, b) != nil {
						return
					}
				}
			}))
			defer backend.Close()
			u, _ := url.Parse(backend.URL)
			guard := httptest.NewServer(handler(u, func() bool { return locked }))
			defer guard.Close()
			resp, e := http.Get(guard.URL + "/health")
			if e != nil || resp.StatusCode != 200 {
				t.Fatal("health", e)
			}
			resp.Body.Close()
			resp, e = http.Get(guard.URL + "/v1/admin/drain")
			if e != nil || resp.StatusCode != 404 {
				t.Fatal("admin", e)
			}
			resp.Body.Close()
			wsURL := "ws" + strings.TrimPrefix(guard.URL, "http") + controlPath
			_, resp, e = websocket.DefaultDialer.Dial(wsURL, nil)
			if e == nil || resp.StatusCode != 401 {
				t.Fatal("upstream auth failure must survive")
			}
			resp.Body.Close()
			h := http.Header{"Authorization": []string{"Bearer test"}, "X-Orca-Test": []string{"retained"}}
			c, _, e := websocket.DefaultDialer.Dial(wsURL, h)
			if e != nil {
				t.Fatal(e)
			}
			defer c.Close()
			c.SetReadDeadline(time.Now().Add(5 * time.Second))
			for _, kind := range []string{"host-hello", "host-challenge-ack", "auth-refresh", "pong", "invite-create", "device-credential-install", "future-pairing", "device-resume-confirm", "device-revoke", "device-credential-install-status"} {
				b, _ := json.Marshal(map[string]string{"type": kind, "reqId": "test-id"})
				if e = c.WriteMessage(websocket.TextMessage, b); e != nil {
					t.Fatal(e)
				}
				_, reply, e := c.ReadMessage()
				if e != nil {
					t.Fatal(e)
				}
				shouldPass := kind != "future-pairing" && (!locked || (kind != "invite-create" && kind != "device-credential-install"))
				if shouldPass {
					if string(reply) != string(b) {
						t.Fatalf("unexpected reply %s", reply)
					}
					select {
					case got := <-received:
						if got != string(b) {
							t.Fatal(got)
						}
					case <-time.After(time.Second):
						t.Fatal("not forwarded")
					}
				} else {
					var m map[string]string
					json.Unmarshal(reply, &m)
					if m["type"] != "control-error" || m["reqId"] != "test-id" {
						t.Fatal(string(reply))
					}
					select {
					case got := <-received:
						t.Fatal("denied frame forwarded", got)
					default:
					}
				}
			}
		})
	}
}
