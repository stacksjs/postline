<div lang="es">

# Recuperar la cuenta del propietario

Si todavía tienes una llave de acceso registrada, úsala para iniciar sesión.
Para restablecer la contraseña desde el servidor, usa la misma dirección de
correo que introdujiste en la configuración inicial. La aplicación para Mac no
tiene contraseña de inicio de sesión porque solo responde a su propia ventana,
por lo que esta guía aplica únicamente a instalaciones en servidor.

## Docker

Ejecuta este comando desde la copia del repositorio de Postline con la que
iniciaste Docker Compose.

```bash
docker compose -f cloud/compose.yml exec postline bun scripts/serve-container.ts buddy user:add owner@example.com --update
```

Si iniciaste un contenedor independiente, ejecuta el mismo comando de Bun con
`docker exec postline`. Si tu contenedor tiene otro nombre, usa ese nombre.

## Instalación desde el código fuente

Ejecuta el comando desde la copia del repositorio de Postline en el servidor
para que use la configuración de base de datos de esa instalación.

```bash
./buddy user:add owner@example.com --update
```

El comando muestra la contraseña generada una sola vez. Guárdala en tu gestor
de contraseñas e inicia sesión en la dirección habitual de Postline.

## Pérdida del autenticador y de los códigos de recuperación

Añade `--without-two-factor` al mismo comando. Esto restablece la contraseña,
desvincula el autenticador e invalida los códigos de recuperación anteriores.
Inicia sesión con la nueva contraseña, vuelve a activar la autenticación de
dos factores en **Configuración > Cuenta** y guarda los nuevos códigos de
recuperación.

[Guía de recuperación en inglés](../account-recovery.md)

</div>
