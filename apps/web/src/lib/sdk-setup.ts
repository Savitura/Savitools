/**
 * Setup steps shown next to the generated SDK sample for each language.
 *
 * The Go sample imports only the standard library (fmt, net/http, os, and
 * bytes, encoding/json, net/url when needed), so there is nothing to `go get`;
 * `net/http` in particular ships with Go. Go 1.16 is the first release where
 * module mode is the default, and every API the sample calls dates from Go 1.0.
 * `go run main.go` needs no module, so `go mod init` is only shown for building
 * a binary.
 */
export const GO_MIN_VERSION = '1.16';

export interface SdkSetup {
  heading: string;
  commands: string;
}

export function sdkSetupFor(language: string): SdkSetup | null {
  switch (language) {
    case 'TypeScript':
      return { heading: 'Install Dependencies', commands: 'npm install axios' };
    case 'Python':
      return { heading: 'Install Dependencies', commands: 'pip install requests' };
    case 'Go':
      return {
        heading: 'Prerequisites',
        commands: [
          `# Requires Go ${GO_MIN_VERSION} or later (check with: go version).`,
          '# Standard library only: no go get needed.',
          '# Save the sample as main.go, then:',
          'go run main.go',
          '',
          '# Optional, to build a binary instead:',
          'go mod init example',
          'go build',
        ].join('\n'),
      };
    default:
      return null;
  }
}
