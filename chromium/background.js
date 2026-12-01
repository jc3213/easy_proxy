const systemManifest = chrome.runtime.getManifest();
const systemFirefox = Boolean(systemManifest.browser_specific_settings);
const systemURLs = ['http://*/*', 'https://*/*'];
const systemStorage = {
    mode: 'autopac',
    action: 'none',
    handler: [
        'net::ERR_CONNECTION_REFUSED',
        'net::ERR_CONNECTION_RESET',
        'net::ERR_CONNECTION_TIMED_OUT',
        'net::ERR_NAME_NOT_RESOLVED'
    ],
    network: false,
    reload: 'none',
    preset: null,
    proxies: [],
    exclude: [
        'localhost',
        '127.0.0.1'
    ]
};

if (systemManifest.manifest_version === 3) {
    importScripts('easyproxy.js');
    setInterval(chrome.runtime.getPlatformInfo, 28000);
}

let easyStorage = {};
let easyHandler;
let easyNetwork;
let easyAction;
let easyPreset;
let easyReload;
let easyMode;
let easyInspect = {};
let easyDelayed;

let cacheRules = {};
let cacheRouting = {};
let cacheExclude = {};

chrome.runtime.onMessage.addListener((message, sender, response) => {
    let action = message.action;
    let params = message.params;

    if (action === 'addon_options') {
        response(easyStorage);
        return;
    }

    if (action === 'commit_options') {
        storageUpdated(params, response);
        return true;
    }

    if (action === 'query_pacscript') {
        let pacScript = EasyProxy.getScript(params);
        response(pacScript);
        return;
    }
});

function storageUpdated(json, response) {
    let removed = []
    let new_keys = Object.keys(json);

    for (let i = 0, l = new_keys.length; i < l; i++) {
        let key = new_keys[i];

        if (key in systemStorage) {
            continue;
        }

        if (json.proxies.includes(key)) {
            EasyProxy.addProxy(key, json[key]);
            continue;
        }

        removed.push(key);
        delete json[key];
    }

    let old_proxies = easyStorage.proxies;

    for (let i = 0, l = old_proxies.length; i < l; i++) {
        let proxy = old_proxies[i];

        if (!json[proxy]) {
            EasyProxy.removeProxy(proxy);
            removed.push(proxy);
        }
    }

    EasyProxy.clearDirectRules();
    storageDispatch(json);
    cacheRouting = {};
    cacheExclude = {};
    chrome.storage.local.remove(removed);
    chrome.storage.local.set(json, response);
}

function proxyDispatch() {
    let value;

    if (easyMode === 'autopac') {
        if (systemFirefox) {
            value = { proxyType: 'autoConfig', autoConfigUrl: 'data:,' + EasyProxy.pacScript };
        } else {
            value = { mode: 'pac_script', pacScript: { data: EasyProxy.pacScript } };
        }
    } else if (easyMode === 'direct') {
        if (systemFirefox) {
            value = { proxyType: 'none' };
        } else {
            value = { mode: 'direct' };
        }
    } else {
        let proxy = easyPreset || easyStorage.proxies[0];
        let entries = proxy.split(' ');

        if (systemFirefox) {
            let scheme = entries[0];
            let url = entries[1];
            value = { proxyType: 'manual', passthrough: 'localhost, 127.0.0.1' };

            if (scheme === 'HTTP') {
                value.http = 'http://' + url;
            } else if (scheme === 'HTTPS') {
                value.ssl = 'https://' + url;
            } else {
                value.socks = 'socks://' + url;
                value.socksVersion = scheme === 'SOCKS' ? 4 : 5;
            }
        } else {
            let proxy = entries[1].split(':');
            let singleProxy = { scheme: entries[0].toLowerCase(), host: proxy[0], port: proxy[1] | 0 };
            value = { mode: 'fixed_servers', rules: { singleProxy, bypassList: ['localhost', '127.0.0.1'] } };
        }
    }

    chrome.proxy.settings.set({ value });
}

let popupTab;
let popupPort;

chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'popup') {
        return;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        let tab = tabs[0];
        let tabId = tab.id;
        let routing = EasyProxy.routing;

        let params = {
            match: routing[0],
            tempo: routing[1],
            exclude: routing[2],
            rules: [],
            hosts: [],
            error: [],
            proxies: easyStorage.proxies,
            mode: easyStorage.mode,
            preset: easyStorage.preset,
            tabId,
            url: tab.url
        };

        let inspect = easyInspect[tabId];

        if (inspect) {
            params.rules = Array.from(inspect.rules);
            params.hosts = Array.from(inspect.hosts);
            params.error = Array.from(inspect.error);
        }

        port.postMessage({ action: 'proxy_init', params });

        popupTab = tabId;
        popupPort = port;
    });

    port.onMessage.addListener((message) => {
        let action = message.action;
        let params = message.params;

        if (action === 'popup_submit') {
            popupSubmit(params);
            return;
        }

        if (action === 'popup_purge') {
            cacheRouting = {};
            EasyProxy.clearTempRules();
            proxyDispatch();
            reloadTabs(params.tabId, params.url);
            return;
        }

        if (action === 'popup_mode') {
            let mode = params.mode;
            easyMode = mode;
            easyStorage.mode = mode;
            proxyDispatch();
            chrome.storage.local.set({ mode });
            reloadTabs(params.tabId, params.url);
            return;
        }
    });

    port.onDisconnect.addListener(() => {
        popupPort = null;
        popupTab = null;
    });
});

function popupMessage(tabId, action, params) {
    if (tabId === popupTab) {
        popupPort.postMessage({ action, params });
    }
}

function popupSubmit(params) {
    let changes = params.changes;
    let updated = new Set();

    for (let i = 0, l = changes.length; i < l; i++) {
        let change = changes[i];
        let type = change.type;
        let proxy = change.proxy;
        let rule = change.rule;
        let action = change.action;

        if (type === 'match') {
            updated.add(proxy);

            if (action === 'add') {
                EasyProxy.addRule(proxy, rule);
            } else {
                EasyProxy.removeRule(proxy, rule);
            }
        } else if (type === 'tempo') {
            if (action === 'add') {
                EasyProxy.addTempRule(proxy, rule);
            } else {
                EasyProxy.removeTempRule(proxy, rule);
            }
        } else {
            if (action === 'add') {
                EasyProxy.addDirectRule(rule);
            } else {
                console.log(rule);
                EasyProxy.removeDirectRule(rule);
            }
        }
    }

    for (let u of updated) {
        easyStorage[u] = EasyProxy.getRules(u);
    }

    easyStorage['exclude'] = EasyProxy.getDirectRules();
    chrome.storage.local.set(easyStorage);
    cacheRouting = {};
    cacheExclude = {};
    proxyDispatch();
    reloadTabs(params.tabId, params.url);
}

function reloadTabs(tabId, url) {
    if (easyReload === 'none') {
        return;
    }

    if (easyReload === 'current') {
        chrome.tabs.reload(tabId);
        return;
    }

    if (easyReload === 'related') {
        let host = getHostname(url);
        url = ['http://' + host + '/*', 'https://' + host + '/*'];
    } else if (easyReload === 'all') {
        url = systemURLs;
    }

    chrome.tabs.query({ url, currentWindow: true }, (tabs) => {
        for (let i = 0, l = tabs.length; i < l; i++) {
            chrome.tabs.reload(tabs[i].id);
        }
    });
}

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    if (details.frameId === 0) {
        initInspector(details.tabId, details.url);
    }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    let url = changeInfo.url;

    if (!url) {
        return;
    }

    let inspect = easyInspect[tabId];

    if (!inspect || inspect.url !== url) {
        initInspector(tabId, url);
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    delete easyInspect[tabId];
});

function initInspector(id, url) {
    if (!url.startsWith('http')) {
        return;
    }

    let host = getHostname(url);
    let rule = EasyProxy.makeRule(host);
    easyInspect[id] = { rules: new Set([rule]), hosts: new Set([host]), error: new Set(), index: 0, url };
    popupMessage(id, 'proxy_sync', { host, rule });
}

function getHostname(url) {
    let start = url.indexOf('//') + 2;
    let end = url.indexOf('/', start);
    let host = url.substring(start, end);
    let at = host.indexOf('@');

    if (at !== -1) {
        host = host.substring(at + 1);
    }

    let colon = host.indexOf(':');

    if (colon !== -1) {
        host = host.substring(0, colon);
    }

    return host;
}

chrome.webRequest.onBeforeRequest.addListener((details) => {
    let tabId = details.tabId;

    if (tabId === -1) {
        return;
    }

    let url = details.url;
    let inspect = easyInspect[tabId];

    if (!inspect) {
        inspect = { rules: new Set(), hosts: new Set(), error: new Set(), index: 0, url };
        easyInspect[tabId] = inspect;
    }

    let hosts = inspect.hosts;
    let rules = inspect.rules;
    let host = getHostname(url);
    let rule = cacheRules[host];

    if (rule === undefined) {
        rule = EasyProxy.makeRule(host);
        cacheRules[host] = rule;
    }

    if (!hosts.has(host)) {
        hosts.add(host);
        rules.add(rule);
        popupMessage(tabId, 'proxy_sync', { host, rule });
    }

    if (!easyNetwork || easyMode === 'direct') {
        return;
    }

    let routing = cacheRouting[host];

    if (routing === undefined) {
        routing = EasyProxy.findProxy(host);
        cacheRouting[host] = routing;
    }

    if (routing) {
        chrome.action.setBadgeText({ tabId, text: `${++inspect.index}` });
    }
}, { urls: systemURLs });

chrome.webRequest.onErrorOccurred.addListener((details) => {
    let error = details.error;

    if (!easyHandler.has(error) || !easyPreset) {
        return;
    }

    let url = details.url;
    let host = getHostname(url);

    if (easyAction === 'none') {
        let rule = cacheRules[host];

        if (rule === undefined) {
            rule = EasyProxy.makeRule(host);
            cacheRules[host] = rule;
        }

        let error = easyInspect[tabId].error;
        error.add(host);
        error.add(rule);
        popupMessage(tabId, 'proxy_error', { host, rule });
        return;
    }

    let routing = cacheRouting[host];

    if (routing === undefined) {
        routing = EasyProxy.findProxy(host);
        cacheRouting[host] = routing;
    }

    let exclude = cacheExclude[host];

    if (exclude === undefined) {
        exclude = EasyProxy.findDirect(host);
        cacheExclude[host] = exclude;
    }

    if (routing || exclude) {
        return;
    }

    let tabId = details.tabId;

    if (easyAction === 'match') {
        EasyProxy.addRule(easyPreset, host);
        clearTimeout(easyDelayed);
        easyDelayed = setTimeout(() => {
            chrome.storage.local.set({ [easyPreset]: EasyProxy.getRules(easyPreset) });
        }, 3000);
    } else {
        EasyProxy.addTempRule(easyPreset, host);
    }

    proxyDispatch();
    popupMessage(tabId, 'proxy_' + easyAction, host);
    reloadTabs(tabId, url);
}, { urls: systemURLs });

function storageDispatch(json) {
    EasyProxy.addDirectRule(['localhost', '127.0.0.1'].concat(json.exclude));
    easyStorage = json;
    easyNetwork = json.network;
    easyHandler = new Set(json.handler);
    easyAction = json.action;
    easyPreset = json.preset;
    easyReload = json.reload;
    easyMode = json.mode;
    easyStorage.exclude = EasyProxy.getDirectRules();
    proxyDispatch();
}

if (!chrome.action) {
    chrome.action = chrome.browserAction;
}

chrome.action.setBadgeBackgroundColor({ color: '#2940D9' });

chrome.storage.local.get(null, async (json) => {
    let storage = { ...systemStorage, ...json };
    let proxies = storage.proxies;

    for (let i = 0, l = proxies.length; i < l; i++) {
        let proxy = proxies[i];
        EasyProxy.addProxy(proxy, storage[proxy]);
    }

    storageDispatch(storage);
});
