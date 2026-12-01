const EasyProxy = (() => {
    let TLD = new Set([ 'ac', 'co', 'com', 'edu', 'go', 'gov', 'ne', 'net', 'or', 'org', 'sch' ]);

    let coreMap = new Map();
    let tempMap = new Map();
    let skipSet = new Set();

    let coreRules = {};
    let tempRules = {};
    let skipRules = {};

    let pacScript = '\n\
function FindProxyForURL(url, host) {\n\
    for (;;) {\n\
        var proxy = RULES[host];\n\n\
        if (proxy !== undefined) {\n            return proxy;\n        }\n\n\
        var dot = host.indexOf(".");\n\n\
        if (dot < 0) {\n            return "DIRECT";\n        }\n\n\
        host = host.substring(dot + 1);\n\
    }\n\
}';

    function findProxy(RULES, host) {
        for (;;) {
            let proxy = RULES[host];

            if (proxy !== undefined) {
                return proxy;
            }

            let dot = host.indexOf('.');

            if (dot < 0) {
                return;
            }

            host = host.substring(dot + 1);
        }
    }

    function addRule(ruleSet, RULES, proxy, rule) {
        if (Array.isArray(rule)) {
            let added = false;

            for (let i = 0, l = rule.length; i < l; i++) {
                let r = rule[i];

                if (RULES[r] === undefined) {
                    added = true;
                    RULES[r] = proxy;
                    ruleSet.add(r);
                }
            }

            return added;
        } else if (typeof rule === 'string') {
            if (RULES[rule] === undefined) {
                RULES[rule] = proxy;
                ruleSet.add(rule);
                return true;
            }
        }

        return false;
    }

    function addProxyRule(ruleMap, RULES, proxy, rule) {
        let ruleSet = ruleMap.get(proxy);

        if (ruleSet === undefined) {
            ruleSet = new Set();
            ruleMap.set(proxy, ruleSet);
        }

        return addRule(ruleSet, RULES, proxy, rule);
    }

    function removeRule(ruleSet, RULES, proxy, rule) {
        if (Array.isArray(rule)) {
            let removed = false;

            for (let i = 0, l = rule.length; i < l; i++) {
                let r = rule[i];

                if (RULES[r] === proxy) {
                    removed = true;
                    delete RULES[r];
                    ruleSet.delete(r);
                }
            }

            return removed;
        } else if (typeof rule === 'string') {
            if (RULES[rule] === proxy) {
                delete RULES[rule];
                ruleSet.delete(rule);
                return true;
            }
        }

        return false;
    }

    function removeProxyRule(ruleMap, RULES, proxy, rule) {
        let ruleSet = ruleMap.get(proxy);

        if (ruleSet === undefined) {
            return false;
        }

        return removeRule(ruleSet, RULES, proxy, rule);
    }

    function getRules(ruleMap, proxy) {
        if (proxy === undefined) {
            return;
        }

        if (typeof proxy === 'string') {
            let ruleSet = ruleMap.get(proxy);

            if (ruleSet !== undefined) {
                return Array.from(ruleSet);
            }

            return;
        }

        if (proxy === undefined || proxy === null) {
            proxy = ruleMap.keys();
        } else if (!Array.isArray(proxy)) {
            return;
        }

        let result = {};

        for (let p of proxy) {
            let ruleSet = ruleMap.get(p);
            result[p] = Array.from(ruleSet);
        }

        return result;
    }

    function listRules(ruleMap) {
        let rules = [];

        for (let ruleSet of ruleMap.values()) {
            rules.push(Array.from(ruleSet));
        }

        return rules;
    }

    function clearRules(ruleSet, RULES, proxy) {
        if (ruleSet.size > 0) {
            for (let r of ruleSet) {
                if (RULES[r] === proxy) {
                    delete RULES[r];
                }
            }

            ruleSet.clear();
        }

        return true;
    }

    function clearProxyRules(ruleMap, RULES, proxy) {
        if (typeof proxy === 'string') {
            let ruleSet = ruleMap.get(proxy);

            if (ruleSet !== undefined) {
                return clearRules(ruleSet, RULES, proxy);
            }
        }

        if (proxy === undefined || proxy === null) {
            proxy = ruleMap.keys();
        } else if (!Array.isArray(proxy)) {
            return false;
        }

        for (let p of proxy) {
            let lastSet = ruleMap.get(p);
            clearRules(lastSet, RULES, proxy);
        }

        return true;
    }

    return {
        get routing() {
            return [ { ...coreRules }, { ...tempRules }, { ...skipRules } ];
        },

        get pacScript() {
            let proxies = [];
            let scripts = [];

            let global = coreRules['*'] || tempRules['*'] || skipRules['*'];

            if (global !== undefined) {
                return 'function FindProxyForURL(url, host) {\n    return "' + global + '";\n}\n';
            }

            for (let entries of coreMap) {
                let proxy = entries[0];
                let coreSet = entries[1];
                let tempSet = tempMap.get(proxy);
                let coreSize = coreSet.size;
                let tempSize = tempSet.size;

                if (coreSize == 0 && tempSize === 0) {
                    continue;
                }

                let id = 'PROXY' + proxies.length;
                proxies.push('var ' + id + ' = "' + proxy + '";');

                if (coreSize > 0) {
                    for (let c of coreSet) {
                        scripts.push('    "' + c + '": ' + id);
                    }
                }

                if (tempSize > 0) {
                    for (let t of tempSet) {
                        scripts.push('    "' + t + '": ' + id);
                    }
                }
            }

            if (skipSet.size > 0) {
                for (let s of skipSet) {
                    scripts.push('    "' + s + '": ' + '"DIRECT"');
                }
            }

            if (proxies.length === 0) {
                return 'function FindProxyForURL(url, host) {\n    return "DIRECT";\n}\n';
            }

            return proxies.join('\n') + '\n\nvar RULES = {\n' + scripts.join(',\n') + '\n};\n' + pacScript;
        },

        getScript(proxy) {
            let coreSet = coreMap.get(proxy);

            if (coreSet === undefined || coreSet.size === 0) {
                return 'function FindProxyForURL(url, host) {\n    return "DIRECT";\n}\n';
            }

            if (coreSet.has('*')) {
                return 'function FindProxyForURL(url, host) {\n    return "' + proxy + '";\n}\n';
            }

            let scripts = [];

            for (let c of coreSet) {
                scripts.push('    "' + c + '": PROXY');
            }

            return 'var PROXY = "' + proxy + '";\n\nvar RULES = {\n' + scripts.join(',\n') + '\n};\n' + pacScript;
        },

        makeRule(host) {
            let array = host.split('.');

            if (array.length < 2) {
                return host;
            }

            let sbd = array.at(-3);
            let sld = array.at(-2);
            let tld = array.at(-1);

            if (sbd !== undefined && TLD.has(sld)) {
                return sbd + '.' + sld + '.' +tld;
            }

            return sld + '.' +tld;
        },

        addProxy(proxy, rules) {
            let coreSet = coreMap.get(proxy);

            if (coreSet !== undefined) {
                for (let c of coreSet) {
                    if (coreRules[c] === proxy) {
                        delete coreRules[c];
                    }
                }
            }

            let tempSet = tempMap.get(proxy);

            if (tempSet !== undefined) {
                for (let t of tempSet) {
                    if (tempRules[t] === proxy) {
                        delete tempRules[t];
                    }
                }
            }

            let newSet = new Set();

            if (Array.isArray(rules) && rules.length !== 0) {
                for (let i = 0, l = rules.length; i < l; i++) {
                    let rule = rules[i];
                    let coreProxy = coreRules[rule];

                    if (coreProxy !== undefined && coreProxy !== proxy) {
                        coreMap.get(coreProxy).delete(rule);
                    }

                    coreRules[rule] = proxy;
                    newSet.add(rule);
                }
            }

            coreMap.set(proxy, newSet);
            tempMap.set(proxy, new Set());
            return true;
        },

        removeProxy(proxy) {
            let coreSet = coreMap.get(proxy);

            if (coreSet === undefined) {
                return false;
            }

            if (coreSet.size > 0) {
                for (let c of coreSet) {
                    if (coreRules[c] === proxy) {
                        delete coreRules[c];
                    }
                }
            }

            let tempSet = tempMap.get(proxy);

            if (tempSet.size > 0) {
                for (let t of tempSet) {
                    if (tempRules[t] === proxy) {
                        delete tempRules[t];
                    }
                }
            }

            coreMap.delete(proxy);
            tempMap.delete(proxy);
            return true;
        },

        findProxy(host) {
            return findProxy(coreRules, host) || findProxy(tempRules, host);
        },

        findDirect(host) {
            return findProxy(skipRules, host);
        },

        hasProxy(proxy) {
            return coreMap.has(proxy);
        },

        listProxies() {
            return Array.from(coreMap.keys());
        },

        addRule(proxy, rule) {
            return addProxyRule(coreMap, coreRules, proxy, rule);
        },

        addTempRule(proxy, rule) {
            return addProxyRule(tempMap, tempRules, proxy, rule);
        },

        addDirectRule(rule) {
            return addRule(skipSet, skipRules, 'DIRECT', rule);
        },

        removeRule(proxy, rule) {
            return removeProxyRule(coreMap, coreRules, proxy, rule);
        },

        removeTempRule(proxy, rule) {
            return removeProxyRule(tempMap, tempRules, proxy, rule);
        },

        removeDirectRule(rule) {
            return removeRule(skipSet, skipRules, 'DIRECT', rule);
        },

        hasRule(rule) {
            return coreRules[rule] !== undefined;
        },

        hasTempRule(rule) {
            return tempRules[rule] !== undefined;
        },

        hasDirectRule(rule) {
            return skipRules[rule] !== undefined;
        },

        getRules(proxy) {
            return getRules(coreMap, proxy);
        },

        getTempRules(proxy) {
            return getRules(tempMap, proxy);
        },

        getDirectRules() {
            return Array.from(skipSet);
        },

        listRules() {
            return listRules(coreMap);
        },

        listTempRules() {
            return listRules(tempMap);
        },

        listDirectRules() {
            return [Array.from(skipSet)];
        },

        clearRules(proxy) {
            return clearProxyRules(coreMap, coreRules, proxy);
        },

        clearTempRules(proxy) {
            return clearProxyRules(tempMap, tempRules, proxy);
        },

        clearDirectRules() {
            return clearRules(skipSet, skipRules, 'DIRECT');
        }
    };
})();
