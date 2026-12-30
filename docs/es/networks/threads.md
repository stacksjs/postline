<div lang="es">

# Threads

**Necesitas** una aplicación de Meta con la API de Threads y tu cuenta de Threads registrada como cuenta de prueba. El registro es gratuito.

1. Abre [developers.facebook.com/apps](https://developers.facebook.com/apps) y crea una aplicación con el caso de uso **Access the Threads API**.
2. En la configuración de la API de Threads, añade como **Redirect Callback URL** la dirección de redirección que muestra Postline en **Configuración > Canales**.
3. En **App roles**, añade tu cuenta de Threads como **Threads tester**. Acepta la invitación en la aplicación de Threads bajo **Settings > Account > Website permissions**.
4. Copia **Threads App ID** y **Threads App Secret** en **Configuración > Canales > Tus aplicaciones de redes sociales > Threads**. Guarda y conecta tu cuenta.

Postline solicita `threads_basic` y `threads_content_publish` de forma predeterminada para que puedas publicar sin pedir permiso de eliminación. En modo de desarrollo, la aplicación publica solo para las cuentas de prueba. Para una instalación con un solo propietario basta con tu propia cuenta de prueba, sin revisión.

Conectar y Probar conexión requieren que Threads emita un token de larga duración.
Si falla el intercambio, revisa la app de desarrollador y vuelve a intentarlo desde Canales.
Postline conserva la conexión existente con Threads.
[Documentación de los tokens de Threads](https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens).

- **Límites.** Cada publicación admite 500 caracteres y hasta cuatro imágenes. Threads descarga las imágenes desde una dirección pública. Si usas un portátil o la aplicación para Mac, activa **Configuración > General > Compartir imágenes mediante un enlace temporal**.
- **Eliminación.** La eliminación es opcional. Habilita `threads_delete` en tu aplicación de Meta, abre **Configuración > Canales > Tus aplicaciones de redes sociales > Threads**, marca **Solicitar permiso de Limpieza de Threads** y guarda. Si ya habías conectado Threads antes de activar esta opción, Canales muestra el aviso **Volver a conectar Threads** y Limpieza bloquea la eliminación en la vista previa hasta que completes esa reconexión. Si tu aplicación de Meta aún no tiene `threads_delete`, Postline informa el permiso faltante sin afectar tu conexión actual. En **Limpieza**, elige **Publicaciones hechas desde Postline**. Threads permite 100 eliminaciones por cuenta al día. [Permisos de eliminación de Meta](https://developers.facebook.com/documentation/threads/posts/delete-posts).
- **Bandeja de entrada.** Threads carece de una API de mensajería.

## Métricas de interacción

Concede `threads_manage_insights`, marca **Consultar métricas de interacción** en la configuración de la aplicación de Threads en Postline y vuelve a conectar la cuenta. [Documentación de Threads](https://developers.facebook.com/docs/threads/insights/).

[Guía en inglés](../../networks/threads.md)

</div>
