<div lang="es">

# Conectar redes sociales

Postline publica desde tus cuentas. Para conectar una red que usa OAuth, registra una aplicación de desarrollador con esa red e introduce su ID y su secreto en **Configuración > Canales > Tus aplicaciones de redes sociales**. Los secretos guardados se cifran en reposo (con el Llavero de inicio de sesión en Mac o `APP_KEY` en un servidor) y tienen prioridad sobre las variables de `.env`. Las condiciones y los costos de la aplicación dependen de cada red.

| Red | Qué necesitas |
| --- | --- |
| [Bluesky](./bluesky.md) | Tu identificador y una contraseña de aplicación |
| [Mastodon](./mastodon.md) | Tu instancia y un token de acceso |
| [LinkedIn](./linkedin.md) | Una aplicación de desarrollador de LinkedIn |
| [Threads](./threads.md) | Una aplicación de Meta con la API de Threads |
| [Instagram](./instagram.md) | Una aplicación de Meta, una cuenta profesional y una página de Facebook |
| [Reddit](./reddit.md) | Una aplicación OAuth de Reddit aprobada |
| [The Open Times](./opentimes.md) | La URL de tu publicación y un token de API |
| [X](./x.md) | Inicia sesión en X desde Postline en el Mac (macOS 14+), o una aplicación opcional de desarrollador con OAuth 2.0 |

La dirección de redirección que pide cada red aparece junto a sus campos en **Configuración > Canales > Tus aplicaciones de redes sociales**. En un servidor tiene el formato `https://<tu-dirección>/api/postline/<red>/callback`. Para X, usa `twitter` como nombre de red en esa dirección. En la aplicación para Mac, Postline recuerda su puerto local entre aperturas y muestra la dirección de retorno que debes copiar; si otro programa ocupa el puerto y la dirección cambia, actualízala en la consola de desarrolladores antes de volver a conectar. **Conectar** y **Probar conexión** abren la autorización en tu navegador predeterminado y vuelven a Postline automáticamente.

Después de guardar una aplicación OAuth, elige **Probar conexión** y completa el inicio de sesión en la red. Cuando la prueba termine, selecciona **Conectar** en la tarjeta de su canal para poder publicar. La prueba de X consulta tu perfil y se descuenta del presupuesto diario de lecturas.

Para desconectar una cuenta más adelante, haz clic en el botón de quitar (`×`) junto a su identificador en la tarjeta del canal y confirma en el cuadro de diálogo. Desconectar borra las credenciales guardadas en Postline sin eliminar tus publicaciones ya enviadas; las publicaciones programadas para esa cuenta fallarán hasta que vuelvas a conectarla.

En el Mac (macOS 14 o posterior), la [sesión de X en el navegador](./x.md#sesion-x-mac) también permite publicar mensajes e hilos, eliminar publicaciones, importar menciones visibles a **Escucha social**, importar conversaciones visibles de X Chat en **Bandeja de entrada** y actualizar interacciones de publicaciones que ya están en Postline. Puedes usar esa sesión y la API en el mismo espacio de trabajo.

[Funciones y límites de todas las redes, en inglés](../../networks/index.md)

</div>
