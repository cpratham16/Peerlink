# Build the locked distribution and bootJar before packaging. See docs/DEPLOYMENT.md.
FROM eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70 AS signaling
RUN apk upgrade --no-cache
WORKDIR /app
COPY backend/build/libs/peerlink.jar /app/peerlink.jar
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=65","-jar","peerlink.jar"]

FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8 AS edge
RUN apk upgrade --no-cache
COPY deploy/edge.conf.template /etc/nginx/templates/
COPY frontend/dist/ /srv/
