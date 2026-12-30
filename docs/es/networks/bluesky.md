<div lang="es">

# Bluesky

**Necesitas** tu identificador y una contraseña de aplicación. No hace falta una cuenta de desarrollador.

1. En Bluesky, abre **Settings > Privacy and security > App passwords** y crea una contraseña llamada «Postline». Para leer y responder mensajes directos en la bandeja de entrada de Postline, marca **Allow access to your direct messages**.
2. En Postline, abre **Configuración > Canales > Bluesky**. Escribe tu identificador (`tu-nombre.bsky.social` o tu propio dominio) y la contraseña de aplicación. Luego conecta la cuenta.

También puedes usar una cuenta alojada en otro servidor personal de AT Protocol (PDS) distinto de `bsky.social`: Postline resuelve el DID de tu identificador (`/.well-known/atproto-did` o el resolvedor público de AT Protocol) y consulta su documento `did:plc` o `did:web` para comunicarse directamente con tu servidor HTTPS. Para añadir otra cuenta, repite la conexión con su identificador.

- **Límites y tarjetas de enlace.** Cada publicación admite 300 caracteres y hasta cuatro imágenes o un vídeo MP4. Cuando una publicación incluye una URL y no tiene archivos adjuntos, Postline obtiene los metadatos Open Graph y la miniatura de la página para adjuntar automáticamente una tarjeta de enlace externa de Bluesky. Si adjuntas contenido y añades una tarjeta de enlace, Bluesky muestra el adjunto.
- **Reintentos seguros.** Cada publicación de Bluesky usa una clave de registro determinista (TID) calculada a partir de la publicación y la cuenta, de modo que reintentar tras un fallo de red o tiempo de espera recupera la publicación ya creada en lugar de duplicarla.
- **Citas y etiquetas de contenido.** En el editor, abre las opciones de citas y etiquetas de Bluesky. Pega el enlace o URI AT de una publicación cuyo autor permita citarla. Separa las etiquetas con comas. La cita aparece en la primera publicación de un hilo y las etiquetas se aplican a todas.
- **Bandeja de entrada.** En **Respuestas y menciones**, elige **Responder** para contestar públicamente desde la cuenta que recibió el mensaje. Postline conserva la respuesta en la conversación original. Si hay un problema con el envío, revisa la **Cola**.
- **Protege el acceso a tu cuenta.** Usa una contraseña de aplicación. Puedes revocarla en cualquier momento desde la pantalla donde la creaste.

[Guía en inglés](../../networks/bluesky.md)

</div>
