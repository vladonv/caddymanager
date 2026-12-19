# Use a glibc-based Node image to avoid musl/glibc native-addon incompatibilities
FROM node:26-trixie-slim

RUN mkdir -p /usr/src/node-app && chown -R node:node /usr/src/node-app
RUN mkdir -p /app/data && chown -R node:node /app/data

# Install PM2 globally before switching to node user
RUN npm install pm2 -g

WORKDIR /usr/src/node-app

# Accept build arguments
ARG BUILD_NUMBER=unknown
ARG GIT_COMMIT=unknown
ARG GIT_BRANCH=unknown
ARG BUILD_DATE=unknown

# Set environment variables from build args
ENV BUILD_NUMBER=$BUILD_NUMBER
ENV GIT_COMMIT=$GIT_COMMIT
ENV GIT_BRANCH=$GIT_BRANCH
ENV BUILD_DATE=$BUILD_DATE

COPY package*.json ./

# better-sqlite3 >= 13 ships N-API prebuilt binaries (ABI-stable across Node
# versions), so no compiler toolchain is needed. Its implicit node-gyp install
# script is denied via package.json "allowScripts" (honoured by npm >= 12).
RUN npm ci && chown -R node:node /usr/src/node-app

# Copy project files and switch to unprivileged user for runtime
COPY --chown=node:node . .
USER node

# Generate build info with passed environment variables and ensure it completes
RUN node scripts/generateBuildInfo.js && \
    echo "Verifying build info files exist:" && \
    ls -la src/build-info.* || echo "No build-info files found"

EXPOSE 3000

CMD ["npm", "start"]