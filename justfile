client := "../audiobookshelf-client-react"

# Build the sibling React checkout, including its standalone runtime.
build-client:
    cd "{{client}}" && corepack pnpm install --frozen-lockfile && corepack pnpm build && corepack pnpm assemble-runtime

# Package both forks together without publishing a client release.
docker-local: build-client
    docker buildx build --load --build-arg CLIENT_SOURCE=local --build-context react-runtime="{{client}}/dist/client-react" -t audiobookshelf:local .
