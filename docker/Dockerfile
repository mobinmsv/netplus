# NetPlus control-plane container
#
# BUILD_ONLY: the Docker daemon was not available on the development host when
# this file was authored. The Compose stack has not been run or acceptance
# tested. Do not present it as verified deployment.
FROM node:22-bookworm-slim AS build
WORKDIR /src
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@8.6.11 --activate
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/host-agent/package.json apps/host-agent/package.json
COPY apps/electron-client/package.json apps/electron-client/package.json
RUN pnpm install --frozen-lockfile
COPY packages/shared packages/shared
COPY packages/ui packages/ui
COPY apps/api apps/api
COPY apps/web apps/web
RUN pnpm --filter @netplus/api build \
 && pnpm --filter @netplus/web build \
 && pnpm deploy --filter @netplus/api --prod /out

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN useradd --system --uid 10001 --create-home netplus
COPY --from=build /out /app
COPY --from=build /src/apps/api/dist /app/apps/api/dist
COPY --from=build /src/apps/api/migrations /app/apps/api/migrations
COPY --from=build /src/apps/web/dist /app/apps/web/dist
COPY docker/entrypoint.sh /app/entrypoint.sh
RUN chmod 0555 /app/entrypoint.sh && mkdir -p /data && chown -R netplus:netplus /app /data
USER netplus
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/app/entrypoint.sh"]
