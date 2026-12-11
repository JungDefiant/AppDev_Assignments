# Service A - Legacy Monolith (simulated)
# Deliberately plain: one container, one process, one shared database.
FROM node:20-alpine
WORKDIR /app
COPY server.js ./server.js
EXPOSE 3000
# The monolith is deployed as a whole - any change requires shipping
# the entire thing again (the deployment-risk problem this project solves).
CMD ["node", "server.js"]
