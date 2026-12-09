/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
/**
 * Information about a routed request: the request itself and the route variables.
 */
export class RequestInfo {
  /**
   * @param {Request} request request
   * @param {object} variables route variables (`org`, `site`, `path`, `route`)
   */
  static create(request, variables = {}) {
    return new RequestInfo(request, variables);
  }

  constructor(request, variables) {
    this.request = request;
    this.method = request.method;
    this.url = new URL(request.url);
    this.org = variables.org;
    this.site = variables.site;
    this.path = variables.path ?? '/';
    this.route = variables.route;
  }

  /**
   * Query string including the leading `?`, or an empty string.
   */
  get queryString() {
    const search = this.url.searchParams.toString();
    return search ? `?${search}` : '';
  }
}
