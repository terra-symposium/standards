/**
 * packages/error-boundaries/src/lib/next.ts
 * Shared error helpers for Next.js route boundaries.
 */

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Next.js route error with the optional framework-provided diagnostic digest.
 */
export type NextRouteErr = Error & { digest?: string };

/**
 * Props used by a Next.js route error component that can retry rendering.
 */
export type NextRouteErrProps = { error: NextRouteErr; reset: () => void };

/*//////////////////////////////////////////////////
FUNCTIONS
//////////////////////////////////////////////////*/

/**
 * Returns the framework-provided digest without exposing an error message as a public identifier.
 *
 * @param err Route error whose framework digest should be read.
 *
 * @return The framework digest, when present, without exposing the error message.
 */
// @terra-test-source boundaries.next.err-digest
export function errDigest(err: NextRouteErr): string | undefined {
	return err.digest;
}
