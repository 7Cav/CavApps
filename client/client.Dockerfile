# Build

FROM node:lts-alpine

RUN apk add --no-cache curl wget

WORKDIR /client

# Acquire dependencies

COPY package*.json ./

RUN npm install

# Copy source code

COPY . .

# `next build` runs at container start and creates .next/ and cache/ here. Only
# the directory is chowned, so the app cannot change its source or node_modules.

RUN chown node:node /client

USER node

# The release tag, passed by the deploy workflow. GET /version reports it.
# A local build leaves it empty and the route answers "dev". Declared last so
# a new tag rebuilds only this layer.

ARG VERSION
ENV APP_VERSION=$VERSION

# Expose, Deployment is handled by compose to allow server to start first

EXPOSE 3000