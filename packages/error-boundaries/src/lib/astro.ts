/**
 * packages/error-boundaries/src/lib/astro.ts
 * Shared status-code copy for Astro error responses.
 */

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Supported HTTP statuses with shared user-facing error-page copy.
 */
export type ErrStatus = 400 | 401 | 403 | 404 | 500 | 502 | 503;

/**
 * Heading and description shown for one supported error status.
 */
export type ErrStatusCopy = { title: string; description: string };

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

export const ERR_STATUS_COPY: Readonly<Record<ErrStatus, ErrStatusCopy>> = Object.freeze({
	400: { title: 'Bad Request', description: 'The server could not understand the request due to invalid syntax.' },
	401: { title: 'Unauthorized', description: 'You need to authenticate to access this resource.' },
	403: { title: 'Forbidden', description: 'You do not have permission to access this resource.' },
	404: { title: 'Not Found', description: 'The requested page or resource could not be found.' },
	500: { title: 'Internal Server Error', description: 'The server encountered an unexpected condition preventing it from fulfilling the request.' },
	502: { title: 'Bad Gateway', description: 'The server received an invalid response from an upstream server.' },
	503: { title: 'Service Unavailable', description: 'The server is currently unable to handle the request due to temporary overload or maintenance.' },
});

/*//////////////////////////////////////////////////
FUNCTIONS
//////////////////////////////////////////////////*/

/**
 * Resolves unknown status values to the safe internal-server-error response.
 *
 * @param status HTTP status code to resolve.
 *
 * @return Shared copy for a supported status, or generic copy for an unknown value.
 */
// @terra-test-source boundaries.astro.err-status-copy
export function errStatusCopy(status: number): ErrStatusCopy {
	return ERR_STATUS_COPY[status as ErrStatus] ?? { title: 'Unknown Error', description: 'Something went wrong.' };
}
