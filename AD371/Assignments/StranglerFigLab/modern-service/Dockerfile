# Service B - Modern Microservice
# Independent build and deploy pipeline, decoupled from the monolith.
FROM node:20-alpine
WORKDIR /app
COPY server.js ./server.js
EXPOSE 3001
# Zero-dependency Node: no npm install, small image, fast cold start.
CMD ["node", "server.js"]
