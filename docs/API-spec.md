# Library settings

The [OpenAPI specification](openapi.json) describes the server API.

`POST /api/libraries` and `PATCH /api/libraries/:id` accept the boolean
`settings.autoMatchNewBooks` for book libraries. An absent value means off.
To enable it for one existing library, send the following PATCH body.

```json
{"settings":{"autoMatchNewBooks":true}}
```

A full scan or folder watcher runs Quick Match once for each newly created book
using the library provider. The ASIN and ISBN skip settings and the server's
metadata overwrite preference apply. Existing items and podcasts are unaffected.
A failed lookup leaves the book in the library. A rescan does not retry the lookup.
