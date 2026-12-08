# Braces

## Overview

Braces expands compact text patterns into the values they represent. This private Terra fork adds a parser nesting limit to upstream braces 3.0.3.

- **Features:**
  - Expand brace alternatives into regular expressions or values.
  - Support ranges, escaping, and configurable parsing options.
  - Limit parser nesting in this private fork.
- **Limitations:** This fork is private and is not published to npm.

## Configuration

### Workspace use

The manifest marks this package private, so this copy is not published to npm. Use it through a workspace dependency when a project needs the fork. Node.js 8 or later is declared in the package manifest.

### Usage

```js
const braces = require('braces');

braces('file-{a,b}.txt'); // ['file-(a|b).txt']
braces.expand('file-{a,b}.txt'); // ['file-a.txt', 'file-b.txt']
```

See the [upstream guide][braces-guide] for ranges, escaping, options, and more examples.

## Development

### Structure

- `index.js`: public expansion and parsing entry points.
- `lib/`: parser, compiler, and expansion logic.
- `FORK.md`: local changes and upstream provenance.

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

Run this package's tests and the consuming workspace checks after a fork change. Document any upstream divergence in [FORK.md](FORK.md).

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

## License

MIT. See [LICENSE](LICENSE) and [FORK.md](FORK.md) for provenance.

[braces-guide]: https://github.com/micromatch/braces#readme
