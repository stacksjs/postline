<div lang="es">

# Reddit

**Necesitas** una aplicación OAuth de Reddit aprobada. Según la política Responsible Builder Policy de Reddit, las aplicaciones OAuth nuevas requieren aprobación de Reddit antes de obtener un ID de cliente.

1. Solicita acceso a la API y registra una aplicación OAuth mediante el proceso de aprobación de Reddit (o abre [reddit.com/prefs/apps](https://www.reddit.com/prefs/apps) si ya tienes una aplicación aprobada) como **web app** o **installed app**.
2. Configura **redirect uri** con la dirección de redirección que muestra Postline en **Configuración > Canales > Tus aplicaciones de redes sociales > Reddit**.
3. Copia el **ID de cliente** (debajo del nombre de la aplicación) y, para una web app, su **secreto** en **Configuración > Canales > Tus aplicaciones de redes sociales > Reddit**. Si es una aplicación instalada, marca **Usar una app pública de Reddit con solo el ID de cliente**.
4. Guarda la aplicación, haz clic en **Conectar Reddit** en la tarjeta de Reddit y autoriza los permisos en Reddit.

Postline solicita `identity`, `submit`, `read`, `edit`, `history` y `mysubreddits` con `duration=permanent` para renovar automáticamente los tokens de acceso de una hora.

- **Subreddits y etiquetas.** En el editor, abre **Opciones de Reddit** para elegir un subreddit (`r/nombre`) o publicar en tu perfil (`u/usuario`), elegir publicación de texto o enlace, seleccionar una etiqueta del subreddit si es obligatoria y marcar contenido NSFW o spoiler. Si dejas el subreddit vacío, se publica en tu perfil de Reddit.
- **Límites.** Hasta 300 caracteres en el título, 40 000 caracteres en publicaciones de texto y una imagen por publicación (JPEG, PNG o GIF de hasta 20 MB, subida directamente a Reddit). Reddit no admite hilos de varias publicaciones.
- **Eliminación.** Reddit es compatible con **Limpieza** tanto para publicaciones hechas desde Postline como para tu historial publicado.
- **Bandeja de entrada.** Los mensajes directos de Reddit no se sincronizan en la bandeja de entrada de Postline.

## Métricas de interacción

Activa **Consultar métricas de interacción** en **Configuración > Canales > Tus aplicaciones de redes sociales > Reddit** para actualizar puntuación, comentarios y publicaciones cruzadas en Estadísticas. [Documentación de la API de Reddit](https://www.reddit.com/dev/api/).

[Guía en inglés](../../networks/reddit.md)

</div>
