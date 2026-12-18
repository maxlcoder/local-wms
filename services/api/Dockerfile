FROM golang:1.23-alpine AS build
WORKDIR /src
COPY . .
RUN go build -mod=mod -o /wms ./cmd/api
FROM alpine:3.21
COPY --from=build /wms /wms
USER 65532
ENTRYPOINT ["/wms"]
