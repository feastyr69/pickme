FROM golang:1.26.10-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/pickme-api ./cmd/api

FROM alpine:3.22
RUN apk add --no-cache ca-certificates wget \
    && addgroup -S app && adduser -S -G app app
COPY --from=build /out/pickme-api /usr/local/bin/pickme-api
RUN printf '#!/bin/sh\nwget -q -O /dev/null http://localhost:8080/health\n' > /usr/local/bin/healthcheck \
    && chmod +x /usr/local/bin/healthcheck
USER app
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pickme-api"]
