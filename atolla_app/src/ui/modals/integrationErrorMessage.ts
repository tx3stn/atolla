import Strings from 'atolla_app/src/Strings';
import type { InternalError } from 'atolla_core/src/utils/Errors';
import { IntegrationErrors } from '../../integrations/IntegrationErrors';

export function integrationErrorMessage(error: InternalError<string>, name: string): string {
	switch (error.err) {
		case IntegrationErrors.OFFLINE.err:
			return Strings.errorsIntegrationOffline();
		case IntegrationErrors.PLUGIN_MISSING.err:
			return Strings.errorsIntegrationPluginMissing(name);
		case IntegrationErrors.TIMED_OUT.err:
			return Strings.errorsIntegrationTimedOut(name);
		case IntegrationErrors.UNAUTHORIZED.err:
			return Strings.errorsIntegrationUnauthorized(name);
		case IntegrationErrors.UNREACHABLE.err:
			return Strings.errorsIntegrationUnreachable(name);
		case IntegrationErrors.WRONG_SERVICE.err:
			return Strings.errorsIntegrationWrongService(name);
		default:
			return Strings.errorsIntegrationRequestFailed(name);
	}
}
