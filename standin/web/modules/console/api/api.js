/** The console shell's calls to the stand-in org's UI API. */
async function request(method, path, body) {
    const res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin'
    });
    if (res.status === 401) {
        location.href = '/login';
        throw new Error('ログインしてください。');
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || res.statusText);
    return json;
}

export const get = (path) => request('GET', path);
export const post = (path, body) => request('POST', path, body || {});
export const patch = (path, body) => request('PATCH', path, body);

export function navigate(url) {
    window.dispatchEvent(new CustomEvent('standin:navigate', { detail: { url } }));
}

const time = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
export const clock = (d = new Date()) => time.format(d);

export const SPRITE = {
    utility: '/_slds/icons/utility-sprite/svg/symbols.svg#',
    standard: '/_slds/icons/standard-sprite/svg/symbols.svg#'
};

export function relative(iso, now = Date.now()) {
    const min = Math.floor((now - new Date(iso).getTime()) / 60000);
    if (min < 1) return 'たった今';
    if (min < 60) return `${min}分前`;
    if (min < 1440) return `${Math.floor(min / 60)}時間前`;
    return `${Math.floor(min / 1440)}日前`;
}
