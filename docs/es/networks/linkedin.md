<div lang="es">

# LinkedIn

**Necesitas** una aplicación de desarrollador de LinkedIn. LinkedIn exige asociarla a una página que administres. El registro es gratuito.

1. Abre [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps) y crea una aplicación asociada a una página que administres. Cualquier página de la que seas administrador puede validar la aplicación.
2. En **Products**, añade tanto **Sign In with LinkedIn using OpenID Connect** como **Share on LinkedIn** hasta que ambos aparezcan en **Added products** (se conceden de inmediato; si falta alguno, LinkedIn rechaza los permisos).
3. En **Auth > OAuth 2.0 settings > Authorized redirect URLs for your app**, añade la dirección exacta que aparece en **Configuración > Canales > Tus aplicaciones de redes sociales > LinkedIn** y haz clic en **Update**. El protocolo, el dominio, el puerto y la ruta `/api/postline/linkedin/callback` deben coincidir exactamente (funciona tanto con una dirección HTTPS alojada como con la dirección local de la aplicación para Mac), o LinkedIn rechazará el inicio de sesión por discrepancia de `redirect_uri`. Si LinkedIn también ha habilitado PKCE nativo para tu aplicación en Mac, puedes usar esa dirección local sin secreto de cliente.
4. En **Configuración > Canales > Tus aplicaciones de redes sociales > LinkedIn**, introduce el **Client ID** y el **Primary Client Secret** (o, si LinkedIn ha habilitado PKCE nativo en Mac, marca **Usar el inicio de sesión nativo de LinkedIn con solo el ID de cliente** y deja el secreto en blanco). Guarda y elige **Conectar LinkedIn**.

Postline solicita `openid`, `profile` y `w_member_social` para identificarte y publicar desde tu perfil.

En Mac, el inicio de sesión abre tu navegador predeterminado y vuelve automáticamente al receptor local de Postline. Para renovar una conexión, vuelve a conectarla en **Canales**. [Guía de OAuth nativo de LinkedIn](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow-native).

## Publicar como página de empresa

Añade **Community Management API** a la misma aplicación y solicita la revisión de LinkedIn. Después, marca **Conectar también las páginas de empresa que administro** antes de iniciar sesión. Postline solicitará `w_organization_social` y `r_organization_admin`, y añadirá una cuenta por cada página en la que puedas publicar. Activa esta opción cuando LinkedIn apruebe el producto, porque sin él LinkedIn rechaza el inicio de sesión.

- **Versión de la API.** Postline envía la cabecera versionada de la API REST de LinkedIn (`202611` por defecto, configurable con `LINKEDIN_API_VERSION`). Los valores caducados o no válidos vuelven automáticamente a la versión fijada vigente.
- **Límites y etiquetas.** Hasta 3.000 caracteres y cuatro imágenes. Las etiquetas como `#opensource` siguen siendo etiquetas clicables en LinkedIn, mientras que los caracteres `#` aislados (como `issue #4` o `C#`) y los signos reservados de LinkedIn se escapan automáticamente.
- **Caducidad.** Las sesiones de LinkedIn caducan después de 60 días, salvo que LinkedIn haya habilitado los tokens de renovación para tu aplicación. Postline indica cuándo debes volver a conectar la cuenta.
- **Limpieza.** Puedes eliminar las publicaciones que enviaste desde Postline. Para listar publicaciones anteriores, necesitas un permiso de socio que LinkedIn concede en casos limitados.

## Métricas de interacción

Cuando habilitas las páginas de empresa, **Consultar métricas de interacción** solicita `r_organization_social_feed`. Para perfiles personales solicita `r_member_social_feed`, un permiso que LinkedIn reserva para ciertos desarrolladores. Activa la opción después de obtener el permiso correspondiente y conecta la cuenta de nuevo. [Documentación de LinkedIn](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/social-metadata-api).

## Primeros comentarios

Selecciona LinkedIn en el editor y abre **Primeros comentarios**. Postline envía el comentario después de que se publique el primer mensaje, desde el mismo perfil o página de empresa. Si LinkedIn rechaza el comentario, puedes reintentarlo en **Cola > Requieren atención**. Si el resultado es incierto, abre la publicación y comprueba si el comentario aparece. [API de comentarios de LinkedIn](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api#create-a-comment).

[Guía en inglés](../../networks/linkedin.md)

</div>
