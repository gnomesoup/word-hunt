FROM node:22-bookworm-slim

ARG GIT_COMMIT=unknown
ENV TZ=UTC

RUN apt-get update \
  && apt-get install -y --no-install-recommends cron nginx \
  && rm -rf /var/lib/apt/lists/* \
  && rm -f /etc/nginx/sites-enabled/default

WORKDIR /app
COPY . /app/

# The browser reads this generated file because a static site cannot inspect Git itself.
RUN printf '{"commit":"%s"}\n' "$GIT_COMMIT" > /app/version.json

COPY docker/nginx.conf /etc/nginx/conf.d/word-hunt.conf
COPY docker/word-hunt.cron /etc/cron.d/word-hunt
COPY docker/entrypoint.sh /usr/local/bin/word-hunt-entrypoint

RUN chmod 0644 /etc/cron.d/word-hunt \
  && chmod 0755 /usr/local/bin/word-hunt-entrypoint \
  && touch /var/log/word-hunt-schedules.log

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/word-hunt-entrypoint"]
