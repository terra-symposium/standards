/**
 * packages/error-boundaries/src/components/react.tsx
 * React error boundary and higher-order wrapper implementations.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { reportBoundaryErr } from '../lib/report.js';

// COMPONENTS
import React, { Component } from 'react';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Receives a render error and boundary metadata for application-owned logging.
 */
export type ErrReporter = (err: Error, report: { name: string; componentStack: string | null }) => void;

/**
 * Configuration and child content accepted by the reusable React error boundary.
 */
export type ErrBoundaryProps = {
	children?: React.ReactNode;
	fallback?: (err: Error) => React.ReactNode;
	name?: string;
	resetKey?: string;
	onError?: ErrReporter;
};

/**
 * Internal React state containing the current descendant render error, if any.
 */
export type ErrBoundaryState = { error: Error | null };

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Wraps a component in a named error boundary without coupling it to application UI.
 *
 * @param CompToWrap Component to render inside the error boundary.
 * @param name Stable name reported when the wrapped component fails.
 * @param onErr Optional callback that receives render errors and component metadata.
 *
 * @return A component with the same props that renders through an error boundary.
 */
// @terra-test-source boundaries.react.with-error-boundary
export function withErrBoundary<P extends object>(CompToWrap: React.ComponentType<P>, name: string, onErr?: ErrReporter): React.ComponentType<P> {
	/**
	 * Renders the wrapped component inside the configured boundary.
	 *
	 * @param props Props forwarded unchanged to the wrapped component.
	 *
	 * @return The wrapped component as a React element under the error boundary.
	 */
		// @terra-test-source boundaries.react.bounded-component
function BoundedComp(props: P): React.JSX.Element {
		return (
			<ErrBoundary name={name} onError={onErr}>
				<CompToWrap {...props} />
			</ErrBoundary>
		);
	}
	BoundedComp.displayName = `withErrBoundary(${CompToWrap.displayName || CompToWrap.name || 'Component'})`;
	return BoundedComp;
}

/**
 * Catches render failures while keeping error reporting and fallback UI injectable.
 */
export class ErrBoundary extends Component<ErrBoundaryProps, ErrBoundaryState> {
	state: ErrBoundaryState = { error: null };
	/**
	 * Stores a descendant render error so the boundary switches to its fallback.
	 *
	 * @param err Error caught while rendering a child.
	 *
	 * @return State containing the captured error.
	 */
		// @terra-test-source boundaries.react.capture-state
static getDerivedStateFromError(err: Error): ErrBoundaryState {
		return { error: err };
	}
	/**
	 * Reports a captured render error with its component stack when a callback is configured.
	 *
	 * @param err Error caught while rendering a child.
	 * @param info React component stack captured for the failed render.
	 */
		// @terra-test-source boundaries.react.report-catch
componentDidCatch(err: Error, info: React.ErrorInfo): void {
		try {
			this.props.onError?.(err, {
				name: this.props.name ?? 'Component',
				componentStack: info.componentStack ?? null,
			});
		} catch (reporterErr) {
			console.error('[Terra error boundary] application reporter failed', reporterErr);
		}
		void reportBoundaryErr(err, this.props.name ?? 'Component');
	}
	/**
	 * Clears the captured error when the boundary receives a new reset key.
	 *
	 * @param prev Props from the previous render, used to detect reset-key changes.
	 */
		// @terra-test-source boundaries.react.reset-state
componentDidUpdate(prev: ErrBoundaryProps): void {
		if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
	}
	/**
	 * Renders the children until an error is captured, then renders fallback content.
	 *
	 * @return The children, configured fallback, or default alert.
	 */
		// @terra-test-source boundaries.react.render-fallback
render(): React.ReactNode {
		if (!this.state.error) return this.props.children;
		if (this.props.fallback) return this.props.fallback(this.state.error);
		return <div role='alert'>An unexpected error occurred while rendering this section.</div>;
	}
}
