# Dictastorm is licensed under the FSL, not MIT

Dictastorm moves from the MIT License to the Functional Source License 1.1 with Apache 2.0 Future License (FSL-1.1-ALv2). Anyone may read, change and self-host it. No one may offer it to others as a competing commercial product or service. Each version becomes Apache 2.0 two years after its release. We chose this because Dictastorm also runs as a hosted service on dictastorm.de, and MIT would let anyone resell that same service with our code.

Dictastorm is now source-available, not open source in the OSI sense. We say so in the README and on the website.

## Considered Options

- **Keep MIT and add a clause.** Rejected: MIT expressly allows selling the software. A clause against that would make it a different, untested license.
- **Elastic License 2.0.** Short and well known, and it forbids offering the software as a managed service. Rejected because it never becomes open source. FSL keeps the spirit of the earlier MIT license by turning every version into Apache 2.0 after two years.
- **Business Source License 1.1.** Similar to FSL, but we would write the Additional Use Grant ourselves. Rejected: FSL is the same idea with fixed, standard terms.
- **AGPL-3.0.** Stays open source and makes a host publish their changes. Rejected because it does not forbid reselling the service.

## Consequences

- Code up to tag `v0-mit` (commit `b8309af`) was released under MIT and stays under MIT. We do not rewrite history: that cannot take back a license already granted.
- Contributors license their work to the Licensor under Apache 2.0 (see `CONTRIBUTING.md`), so dictastorm.de can run the code it publishes.
- The PlantUML server runs as a container of its own and is called over HTTP. Its license is not affected.
