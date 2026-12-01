import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { automationOwnerId, createPostToken, postTokens, revokePostToken } from '../Support/Automation/tokens'
import { publicMessage } from '../Support/Http/action-error'
import { workspaceAutomationText } from '../Support/Localization/workspace'

export default function (cli: CLI) {
  cli
    .command('postline:token:create <name>', workspaceAutomationText.commands.create)
    .option('--days <days>', workspaceAutomationText.commands.days, { default: 30 })
    .action(async (name: string, options: { days: string | number }) => {
      try {
        const token = await createPostToken(automationOwnerId(), name, Number(options.days))
        console.log(token.plainTextToken)
      }
      catch (error) {
        console.error(publicMessage(error))
        process.exitCode = 1
      }
    })

  cli
    .command('postline:token:list', workspaceAutomationText.commands.list)
    .action(async () => {
      try {
        console.log(JSON.stringify((await postTokens(automationOwnerId())).map(({ id, name, expiresAt }) => ({ id, name, expiresAt }))))
      }
      catch (error) {
        console.error(publicMessage(error))
        process.exitCode = 1
      }
    })

  cli
    .command('postline:token:revoke <id>', workspaceAutomationText.commands.revoke)
    .action(async (id: string) => {
      try {
        await revokePostToken(automationOwnerId(), Number(id))
      }
      catch (error) {
        console.error(publicMessage(error))
        process.exitCode = 1
      }
    })
}
