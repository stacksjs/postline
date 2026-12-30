/** Generated from OpenAPI. Do not edit; run buddy generate:openapi. */

export interface paths {
  "/_stacks/email/unsubscribe/{token}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview/{name}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview/{name}/raw": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys/authentication": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys/authentication/options": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys/registration": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys/registration/options": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/passkeys/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor/disable": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor/enable": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor/recovery-codes": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor/setup": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/two-factor/verify": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "challenge_token": string; "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/csrf": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/email/unsubscribe": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/login": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string; "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/logout": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/logout-all": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/newsletter/webhooks/{provider}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "provider": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/accounts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/accounts/default": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/accounts/disconnect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/activity": {
    get: {
    parameters: {
      query?: { "before"?: string; "limit"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/alerts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/alerts/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/analytics": {
    get: {
    parameters: {
      query?: { "days"?: string; "page"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/analytics/links": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/analytics/links/disable": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "code"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/media": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/preview": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/republish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/sync": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string; "identity_id"?: string; "connection_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/unpublish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/blog/update": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bluesky/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bluesky/link-preview": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bluesky/publish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bluesky/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bluesky/timeline": {
    get: {
    parameters: {
      query?: { "limit"?: string; "identity_id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/bootstrap": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string; "start_date"?: string; "end_date"?: string; "timezone"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/activate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "campaign_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/ai/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/generate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "campaign_id"?: string; "count"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/post": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "campaign_id"?: string; "id"?: string; "position"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/post/delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "campaign_id"?: string; "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/campaigns/post/move": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "campaign_id"?: string; "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/composer/presets": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "uuid"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/composer/presets/delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/composer/preview": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/composer/preview-link": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/desktop-network-consent": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/desktop-network-consent/launch": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/desktop/permissions": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/desktop/reveal-log": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/desktop/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/draft-feeds": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "includeExisting"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/draft-feeds/check": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/draft-feeds/remove": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/draft-feeds/state": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string; "active": boolean } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/health": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/import/posts": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox": {
    get: {
    parameters: {
      query?: { "offset"?: string; "identity_id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/archive": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "conversation_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/mentions": {
    get: {
    parameters: {
      query?: { "offset"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/mentions/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/mentions/reply": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/mentions/sync": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "conversation_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/reply": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "conversation_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/sync": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "twitter_identity_id"?: string; "conversation_id"?: string; "older"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/inbox/thread": {
    get: {
    parameters: {
      query?: { "conversation_id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/instagram/auth": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/instagram/callback": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/instagram/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/instagram/pages": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/instagram/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/linkedin/auth": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/linkedin/callback": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/linkedin/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/linkedin/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/listening": {
    get: {
    parameters: {
      query?: { "monitor_id"?: string; "offset"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string; "twitter_browser_background"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/listening/delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/listening/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string; "monitor_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/listening/scan": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "monitor_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/mastodon/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/mastodon/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/media": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/metrics/sync": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "include_x"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/network-apps": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "provider"?: string; "public_client"?: string; "organization_pages"?: string; "engagement_metrics"?: string; "direct_messages"?: string; "first_comments"?: string; "threads_cleanup"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/network-apps/clear": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "provider"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/opentimes/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/opentimes/disconnect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/opentimes/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/posting-slots": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "weekday"?: string; "minute"?: string; "remove"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/providers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/publish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/purge": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "scope"?: string; "providers"?: string; "accounts"?: string; "older_than_days"?: string; "dry_run"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/purge/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/purge/preview": {
    get: {
    parameters: {
      query?: { "scope"?: string; "providers"?: string; "accounts"?: string; "older_than_days"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/purge/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue": {
    get: {
    parameters: {
      query?: { "calendar_from"?: string; "calendar_to"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "ids"?: string; "id"?: string; "undo"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/delete-x-browser-post": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/first-comment/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "target_id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/image": {
    get: {
    parameters: {
      query: { "id"?: string; "index": number }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/item": {
    get: {
    parameters: {
      query?: { "id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/link-x-browser-post": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/publish-now": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/reschedule": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "date"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/undo-delete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "token": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/update": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/queue/video": {
    get: {
    parameters: {
      query?: { "id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/recurring-posts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "id"?: string; "uuid"?: string; "withoutImages"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/reddit/auth": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/reddit/callback": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/reddit/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/reddit/meta": {
    get: {
    parameters: {
      query?: { "identity_id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/reddit/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/ai": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "clearKey"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/delete-everything": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/import": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/retention": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "enabled"?: string; "acknowledged"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/settings/workspace": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "timezone"?: string; "shareMediaByTunnel"?: string; "publishingPaused"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/setup/availability": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/setup/post-status": {
    get: {
    parameters: {
      query?: { "id"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/system": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/threads/auth": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/threads/callback": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/threads/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/threads/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/blogs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/blogs/remove": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/blogs/sync": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "uuid"?: string; "force"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/blogs/update": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string; "active"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/entries/interact": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "uuid": string; "read"?: string; "bookmarked"?: string; "opened"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/feed": {
    get: {
    parameters: {
      query?: { "blog"?: string; "unread"?: string; "limit"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/opml": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/timeline/preferences": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "include_read"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/auth": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/composer-check": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/listening": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/listening-check": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/messages": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/metrics": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/publish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/browser-session/purge": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/callback": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/twitter/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/unread": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/v1/posts": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/postline/workspace/connection": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/r/{code}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head: {
    parameters: {
      query?: never
      header?: never
      path: { "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    patch?: never
    trace?: never
  }
  "/api/register": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email"?: string; "password": string; "name"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/updates/files/{channel}/{target}/{version}/{file}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "channel": string; "target": string; "version": string; "file": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/updates/{platform}/{arch}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "platform": string; "arch": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/locale/{locale}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "locale": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/robots.txt": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/mailgun": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/postmark": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/sendgrid": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/ses": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/payments": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
}

export interface components {
  schemas: {

  }
  requestSchemas: {

  }
}
