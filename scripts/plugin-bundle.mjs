/* SPDX-License-Identifier: GPL-3.0-or-later */
import { transform } from 'esbuild';

// The one definition of the shipped bundle, shared by the build and its checks.
export const pluginBundle = {
  bundle: true, format: 'iife', globalName: 'LocalDictionaryModule',
  platform: 'browser', target: ['firefox140'], legalComments: 'inline',
  // Keep identifiers readable so error reports still name the failing function.
  minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false,
};

// Restore whitespace only. The verification hooks match statements in this form.
export async function reprintBundle(code) {
  return (await transform(code, { target: pluginBundle.target, legalComments: 'inline' })).code;
}
