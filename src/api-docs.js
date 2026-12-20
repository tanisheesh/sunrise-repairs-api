// Interactive API reference served at /api-docs. The OpenAPI spec itself is
// served by this same process at /openapi.json, so the viewer always matches
// the running code. Scalar is loaded from jsDelivr because this project has
// zero dependencies and no bundler.
export const API_DOCS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Sunrise Repairs API — API Docs</title>
  </head>
  <body>
    <script
      id="api-reference"
      data-url="/openapi.json"
      data-configuration='{"theme":"default","darkMode":true,"layout":"modern"}'
    ></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>
`;
