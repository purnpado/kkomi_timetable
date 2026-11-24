# 1단계: React 프론트엔드 프로덕션 빌드 (웹 클라이언트)
FROM node:22-alpine AS web-builder
WORKDIR /web
COPY client/frontend/package.json client/frontend/package-lock.json ./
RUN npm ci
COPY client/frontend/ ./
RUN npm run build

# 2단계: Go 헤드리스 Linux 웹서버 빌드 (웹 클라이언트 webdist 내장)
FROM golang:alpine AS go-builder
WORKDIR /src
ENV GOTOOLCHAIN=auto
COPY go.mod go.sum ./
RUN go mod download
COPY pkg ./pkg
COPY server ./server
RUN rm -rf ./server/cmd/server/webdist && mkdir -p ./server/cmd/server/webdist
COPY --from=web-builder /web/dist ./server/cmd/server/webdist
ARG VERSION=0.2.1-rc.4
ENV CGO_ENABLED=0 GOOS=linux GOARCH=amd64
RUN go build -tags "production headless" -trimpath -buildvcs=false \
    -ldflags="-w -s -X kkomi-timetable/server/internal/ws.ServerVersion=${VERSION}" \
    -o /out/kkomi-timetable-server ./server/cmd/server

# 3단계: 최소 런타임 이미지 (자가 업데이트 볼륨 영속화 지원)
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
ENV TZ=Asia/Seoul
WORKDIR /app
RUN mkdir -p /app/seed_bin /app/live /app/data
COPY --from=go-builder /out/kkomi-timetable-server /app/seed_bin/kkomi-timetable-server
COPY deploy/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/seed_bin/kkomi-timetable-server /app/entrypoint.sh
EXPOSE 18086
ENTRYPOINT ["/app/entrypoint.sh"]
