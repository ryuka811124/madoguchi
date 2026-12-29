/**
 * Builds the stand-in's two pages with the LWC compiler: the service console and the
 * support site. The project's components (force-app/main/default/lwc) are compiled as
 * the `c` namespace; `@salesforce/*` imports become calls into the stand-in org.
 */
import { readdirSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import lwc from '@lwc/rollup-plugin';
import resolve from '@rollup/plugin-node-resolve';

const WEB = dirname(fileURLToPath(import.meta.url));
const ROOT = join(WEB, '../..');
const LWC_DIR = join(ROOT, 'force-app/main/default/lwc');
const DIST = join(WEB, 'dist');
const APEX = join(WEB, 'modules/standin/apex/apex.js');

/** `@salesforce/apex/Class.method`, message channels, the site's base path. */
function salesforceModules() {
    return {
        name: 'salesforce-modules',
        resolveId(id) {
            return id.startsWith('@salesforce/') ? `\0${id}` : null;
        },
        load(id) {
            if (!id.startsWith('\0@salesforce/')) return null;
            const spec = id.slice(1);
            if (spec.startsWith('@salesforce/apex/')) {
                const name = spec.slice('@salesforce/apex/'.length);
                return `import { callApex } from ${JSON.stringify(APEX)};\nexport default function (params) { return callApex(${JSON.stringify(name)}, params); }`;
            }
            if (spec.startsWith('@salesforce/messageChannel/')) {
                return `export default { channel: ${JSON.stringify(spec.slice('@salesforce/messageChannel/'.length))} };`;
            }
            if (spec === '@salesforce/community/basePath') return `export default '/s';`;
            if (spec === '@salesforce/user/Id') return `export default (window.__standin && window.__standin.userId) || null;`;
            this.error(`no stand-in for ${spec}`);
            return null;
        }
    };
}

function copyAssets() {
    return {
        name: 'copy-assets',
        buildStart() {
            mkdirSync(DIST, { recursive: true });
            for (const f of readdirSync(join(WEB, 'src'))) {
                if (/\.(css|svg)$/.test(f)) copyFileSync(join(WEB, 'src', f), join(DIST, f));
            }
        }
    };
}

const modules = [
    ...readdirSync(LWC_DIR).map((name) => ({ name: `c/${name}`, path: join(LWC_DIR, name, `${name}.js`) })),
    { dir: join(WEB, 'modules') }
];

const page = (entry) => ({
    input: join(WEB, `src/${entry}.js`),
    output: { file: join(DIST, `${entry}.js`), format: 'iife', sourcemap: false },
    plugins: [
        salesforceModules(),
        copyAssets(),
        lwc({ rootDir: WEB, modules, enableDynamicComponents: false }),
        resolve(),
        {
            name: 'env',
            transform(code) {
                return code.includes('process.env.NODE_ENV') ? code.replaceAll('process.env.NODE_ENV', JSON.stringify('production')) : null;
            }
        }
    ],
    onwarn(warning, warn) {
        if (warning.code === 'CIRCULAR_DEPENDENCY') return;
        warn(warning);
    }
});

export default [page('console'), page('site')];
