## [1.3.4](https://github.com/da-sites/da-msm/compare/v1.3.3...v1.3.4) (2026-12-22)


### Bug Fixes

* allow any text in placeholder values and _ in link values ([#54](https://github.com/da-sites/da-msm/issues/54)) ([da434f0](https://github.com/da-sites/da-msm/commit/da434f0a49a4199444b73ef1e04732a9a6421fb9))

## [1.3.3](https://github.com/da-sites/da-msm/compare/v1.3.2...v1.3.3) (2026-12-19)


### Bug Fixes

* stop caching DA content at the edge ([#53](https://github.com/da-sites/da-msm/issues/53)) ([10cc98d](https://github.com/da-sites/da-msm/commit/10cc98df8ae53e0f14677d416f27dfcc9c282ab0))

## [1.3.2](https://github.com/da-sites/da-msm/compare/v1.3.1...v1.3.2) (2026-12-18)


### Bug Fixes

* update link text when translation adds the site host to a link ([#52](https://github.com/da-sites/da-msm/issues/52)) ([d0cf251](https://github.com/da-sites/da-msm/commit/d0cf2510bcc4978698891036e33e9f90bb299980))

## [1.3.1](https://github.com/da-sites/da-msm/compare/v1.3.0...v1.3.1) (2026-12-18)


### Bug Fixes

* only check placeholder sheet rows for keys a page uses ([#51](https://github.com/da-sites/da-msm/issues/51)) ([06a253d](https://github.com/da-sites/da-msm/commit/06a253d68be74a3ccf6cdbd5502dddb54ba1eb2f))

# [1.3.0](https://github.com/da-sites/da-msm/compare/v1.2.0...v1.3.0) (2026-12-17)


### Features

* **gateway:** add a dev mode for unpublished connectors ([#44](https://github.com/da-sites/da-msm/issues/44)) ([0ccb196](https://github.com/da-sites/da-msm/commit/0ccb196f93d9de642dd50b0aaf147e463054fb47))
* **gateway:** add GET /gateway/credential-health and the translation config read ([#37](https://github.com/da-sites/da-msm/issues/37)) ([543f115](https://github.com/da-sites/da-msm/commit/543f115c6c5f3c39be90c4e1bfbff9111609cb2b))
* **gateway:** add POST /gateway/egress with the api-key-header auth profile ([#38](https://github.com/da-sites/da-msm/issues/38)) ([6be5a1a](https://github.com/da-sites/da-msm/commit/6be5a1aba73c21fd048ce83762db42f12ae6e2a9))
* **gateway:** add the token-exchange auth profile ([#43](https://github.com/da-sites/da-msm/issues/43)) ([b43e64d](https://github.com/da-sites/da-msm/commit/b43e64d92b7c846478255342d21ab5e0a2354366))
* **gateway:** allow config-scope egress with write on the translation config ([#42](https://github.com/da-sites/da-msm/issues/42)) ([69c12c3](https://github.com/da-sites/da-msm/commit/69c12c3da0feb2e150e0e8b40245e5ff8b7e2b97))
* **gateway:** serve GET /gateway/connectors from a hand-maintained allow list ([#34](https://github.com/da-sites/da-msm/issues/34)) ([70076a7](https://github.com/da-sites/da-msm/commit/70076a764daf8bda82025ea87ea078a70ead3ead))
* **gateway:** store vendor credentials with POST and DELETE /gateway/credentials ([#35](https://github.com/da-sites/da-msm/issues/35)) ([ccfd918](https://github.com/da-sites/da-msm/commit/ccfd918921e1cbbff2ba270354a23dc2549fae03))

# [1.2.0](https://github.com/da-sites/da-msm/compare/v1.1.0...v1.2.0) (2026-12-15)


### Features

* replace placeholders and localize links at preview time ([#32](https://github.com/da-sites/da-msm/issues/32)) ([4226658](https://github.com/da-sites/da-msm/commit/42266580aae8489ecaa83ef24785bd3e433527cf))

# [1.1.0](https://github.com/da-sites/da-msm/compare/v1.0.0...v1.1.0) (2026-12-10)


### Features

* add router and handler structure, linting, tests and semantic-release ([#16](https://github.com/da-sites/da-msm/issues/16)) ([d697118](https://github.com/da-sites/da-msm/commit/d697118e8b33148da96751ad33c3a96d4f4b9493))
