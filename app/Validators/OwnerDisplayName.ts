import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  displayNameProblem,
  normalizeDisplayName,
} from '@stacksjs/auth'
import { defineValidator } from '@stacksjs/validation'
import { workspaceSetupErrors, workspaceText } from '../Support/Localization/workspace'

const displayNameErrors = {
  empty: workspaceText('workspace.setupErrors.displayNameRange', { minimum: DISPLAY_NAME_MIN_LENGTH, maximum: DISPLAY_NAME_MAX_LENGTH }),
  too_long: workspaceText('workspace.setupErrors.displayNameLength', { maximum: DISPLAY_NAME_MAX_LENGTH }),
  control: workspaceSetupErrors.displayNameCharacters,
  markup: workspaceSetupErrors.displayNameCharacters,
  link: workspaceSetupErrors.displayNameLink,
  characters: workspaceSetupErrors.displayNameCharacters,
}

/**
 * Normalizes and validates a workspace owner's display name (length bounds,
 * control/markup/link screening via `@stacksjs/auth`).
 */
export default defineValidator<string, true>({
  name: 'OwnerDisplayName',
  required: true,
  runWhenEmpty: true,
  message: workspaceSetupErrors.nameLength,
  transform(value) {
    return normalizeDisplayName(String(value ?? '').trim())
  },
  validate(value) {
    if (value.length < 2 || value.length > 255)
      return workspaceSetupErrors.nameLength
    const problem = displayNameProblem(value)
    if (problem && problem !== 'too_short')
      return displayNameErrors[problem]
    return true
  },
})
