ARG GO_IMAGE=public.ecr.aws/docker/library/golang:1.23-alpine
FROM ${GO_IMAGE} AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -mod=mod -o /wms ./cmd/api
FROM scratch
COPY --from=build /wms /wms
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
USER 65532:65532
ENTRYPOINT ["/wms"]
