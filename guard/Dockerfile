FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY guard/go.mod guard/go.sum ./
RUN go mod download
COPY guard/main.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags='-s -w' -o /relay-guard .
FROM scratch
COPY --from=build /relay-guard /relay-guard
COPY LICENSE /LICENSE
COPY LICENSES/Gorilla-WebSocket.txt /LICENSE.gorilla
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/relay-guard"]
