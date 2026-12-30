import {
  describe,
  expect,
  it
} from 'vitest';

import {
  collectCheckoutPaths,
  formatCheckoutPaths
} from './checkout-paths.ts';

describe('collectCheckoutPaths', () => {
  it('reports each path inside the checkout once per page', () => {
    const pages = [
      {
        html: '<div data-code="import(&quot;/home/runner/work/lib/lib/src/a&quot;, { with: {} }).A"><code>"/home/runner/work/lib/lib/src/a"</code> /home/runner/work/lib/lib/src/b.ts</div>',
        relativePath: 'a/index.html'
      },
      { html: '<p>file:///home/runner/work/lib/lib/src/a</p>', relativePath: 'b/index.html' }
    ];

    expect(collectCheckoutPaths(pages, '/home/runner/work/lib/lib')).toEqual([
      { path: '/home/runner/work/lib/lib/src/a', relativePath: 'a/index.html' },
      { path: '/home/runner/work/lib/lib/src/b.ts', relativePath: 'a/index.html' },
      { path: '///home/runner/work/lib/lib/src/a', relativePath: 'b/index.html' }
    ]);
  });

  it('finds a Windows path with either separator, a doubled one included', () => {
    const paths = ['F:/dev/lib/src/a', String.raw`F:\dev\lib\src\b`, String.raw`f:\\dev\\lib\\src\\c`];
    const pages = [{ html: paths.map((path) => `<code>${path}</code>`).join(''), relativePath: 'index.html' }];

    expect(collectCheckoutPaths(pages, String.raw`F:\dev\lib`).map(({ path }) => path)).toEqual(paths);
  });

  it('ignores a URL, a longer folder name and a path of another checkout', () => {
    const pages = [{
      html: '<a href="https://example.com/work/lib/src/a">a</a> /work/lib2/src/a /other/work/lib/src/a work/library',
      relativePath: 'index.html'
    }];

    expect(collectCheckoutPaths(pages, '/work/lib')).toEqual([]);
  });
});

describe('formatCheckoutPaths', () => {
  it('prints one line per path', () => {
    expect(formatCheckoutPaths([
      { path: '/r/src/a', relativePath: 'a/index.html' },
      { path: '/r/src/b', relativePath: 'b/index.html' }
    ])).toBe('  a/index.html: /r/src/a\n  b/index.html: /r/src/b');
  });
});
