/** Calls an @AuraEnabled method the way `@salesforce/apex/Class.method` does. */
export async function callApex(name, params) {
    const res = await fetch(`/aura/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params || {}),
        credentials: 'same-origin'
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        const error = new Error(json.message || res.statusText);
        error.body = { message: json.message || res.statusText };
        error.status = res.status;
        throw error;
    }
    return json.returnValue;
}
