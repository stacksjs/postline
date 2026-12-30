# Recover the owner account

[Leer en español](./es/account-recovery.md)

Use a registered passkey to sign in if you still have it. To reset the
password from the server, use the same email address you entered during
first-run setup. The Mac app has no sign-in password because it only answers
its own window, so this recovery guide applies to server installs.

## Docker

Run the command from the Postline checkout used to start Docker Compose.

```bash
docker compose -f cloud/compose.yml exec postline bun scripts/serve-container.ts buddy user:add owner@example.com --update
```

If you started a standalone container, run the same Bun command with
`docker exec postline`. Use its actual name if it differs.

## Source install

Run the command from the current Postline checkout on the server so it uses
that install's database configuration.

```bash
./buddy user:add owner@example.com --update
```

The command prints the generated password once. Save it in your password
manager and sign in to your usual Postline address.

## Lost authenticator and recovery codes

Add `--without-two-factor` to the same command. It resets the password, clears
the authenticator, and invalidates the old recovery codes. Sign in with the new
password, then set up two-factor sign-in again in **Settings > Account** and
save the new recovery codes.
