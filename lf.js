(function () {
    'use strict';

    if (window.lordfilm_cvh_plugin_ready) return;
    window.lordfilm_cvh_plugin_ready = true;

    var PLUGIN_ID = 'lordfilm_cvh';
    var DEFAULT_DOMAIN = 'https://dd.lord2026film.ru';
    var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    var CVH_API_BASE = 'https://plapi.cdnvideohub.com/api/v1/player/sv';
    var QUALITY_OPTIONS = ['auto', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', '144p', 'HLS'];
    var QUALITY_MAP = [
        { field: 'mpeg4kUrl', label: '2160p' },
        { field: 'mpeg2kUrl', label: '1440p' },
        { field: 'mpegQhdUrl', label: '1440p' },
        { field: 'mpegFullHdUrl', label: '1080p' },
        { field: 'mpegHighUrl', label: '720p' },
        { field: 'mpegMediumUrl', label: '480p' },
        { field: 'mpegLowUrl', label: '360p' },
        { field: 'mpegLowestUrl', label: '240p' },
        { field: 'mpegTinyUrl', label: '144p' },
        { field: 'hlsUrl', label: 'HLS' }
    ];

    function getDomain() {
        var raw = DEFAULT_DOMAIN;
        try {
            if (window.Lampa && Lampa.Storage) {
                raw = Lampa.Storage.get('lordfilm_cvh_domain', DEFAULT_DOMAIN);
            }
        } catch (e) {}
        raw = String(raw || DEFAULT_DOMAIN).trim();
        if (!raw) raw = DEFAULT_DOMAIN;
        if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
        return raw.replace(/\/+$/, '');
    }

    function getPreferHls() {
        try {
            if (window.Lampa && Lampa.Storage) {
                return Lampa.Storage.get('lordfilm_cvh_prefer_hls', 'mp4') === 'hls';
            }
        } catch (e) {}
        return false;
    }

    function getDefaultPlayer() {
        try {
            if (window.Lampa && Lampa.Storage) {
                return Lampa.Storage.get('lordfilm_cvh_player', 'default');
            }
        } catch (e) {}
        return 'default';
    }

    function decodeEntities(str) {
        if (!str) return '';
        return String(str)
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;/g, "'")
            .replace(/&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&nbsp;/g, ' ')
            .replace(/&#(\d+);/g, function (_, code) {
                return String.fromCharCode(parseInt(code, 10));
            });
    }

    function stripTags(str) {
        return decodeEntities(String(str || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    }

    function normalizeTitle(str) {
        return decodeEntities(String(str || ''))
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^a-zа-я0-9]+/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractYear(movie) {
        if (!movie) return 0;
        var dateStr = String(movie.release_date || movie.first_air_date || movie.year || '');
        var m = dateStr.match(/(\d{4})/);
        return m ? parseInt(m[1], 10) : 0;
    }

    function resolveUrl(href, domain) {
        if (!href) return '';
        href = decodeEntities(href).trim();
        if (/^https?:\/\//i.test(href)) return href;
        if (href.indexOf('//') === 0) return 'https:' + href;
        if (href.charAt(0) === '/') return domain + href;
        return domain + '/' + href;
    }

    function parseSearchResults(html, domain) {
        var results = [];
        var seen = {};
        if (!html || typeof html !== 'string') return results;

        var chunks = html.split(/<div\s+class="item(?:\s|")/i);
        for (var i = 1; i < chunks.length; i++) {
            var block = chunks[i];
            if (block.length > 6000) block = block.slice(0, 6000);

            var titleMatch = block.match(/<a[^>]*class="[^"]*item__title[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
                || block.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*item__title[^"]*"[^>]*>([\s\S]*?)<\/a>/i);

            if (!titleMatch) continue;

            var url = resolveUrl(titleMatch[1], domain);
            if (!url || !/\/\d+-[^/]+\.html/i.test(url)) continue;
            if (seen[url]) continue;
            seen[url] = true;

            var origTitle = stripTags(titleMatch[2]);
            var altMatch = block.match(/<img[^>]*alt="([^"]+)"/i);
            var ruTitle = '';
            var altYear = 0;
            if (altMatch) {
                var altText = decodeEntities(altMatch[1]).trim();
                var yInAlt = altText.match(/\((\d{4})\)\s*$/);
                if (yInAlt) {
                    altYear = parseInt(yInAlt[1], 10);
                    altText = altText.replace(/\(\d{4}\)\s*$/, '').trim();
                }
                ruTitle = altText.replace(/\s+/g, ' ').trim();
            }

            var yearMatch = block.match(/<div[^>]*class="[^"]*item__year[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            var year = yearMatch ? (parseInt(stripTags(yearMatch[1]), 10) || altYear) : altYear;

            var labelMatch = block.match(/<div[^>]*class="[^"]*item__label[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            var label = labelMatch ? stripTags(labelMatch[1]) : '';

            var displayTitle = ruTitle || origTitle;
            if (origTitle && ruTitle && normalizeTitle(origTitle) !== normalizeTitle(ruTitle)) {
                displayTitle = ruTitle + ' / ' + origTitle;
            }

            results.push({
                url: url,
                ruTitle: ruTitle || origTitle,
                origTitle: origTitle || ruTitle,
                title: displayTitle,
                year: year,
                label: label
            });
        }

        return results;
    }

    function scoreCandidate(item, movie) {
        var score = 0;
        var targetTitles = [];
        if (movie) {
            if (movie.title) targetTitles.push(normalizeTitle(movie.title));
            if (movie.name) targetTitles.push(normalizeTitle(movie.name));
            if (movie.original_title) targetTitles.push(normalizeTitle(movie.original_title));
            if (movie.original_name) targetTitles.push(normalizeTitle(movie.original_name));
        }
        var targetYear = extractYear(movie);
        var itemTitles = [normalizeTitle(item.ruTitle), normalizeTitle(item.origTitle)];

        var bestTitleScore = 0;
        for (var i = 0; i < targetTitles.length; i++) {
            var t = targetTitles[i];
            if (!t) continue;
            for (var j = 0; j < itemTitles.length; j++) {
                var c = itemTitles[j];
                if (!c) continue;
                if (c === t) {
                    if (60 > bestTitleScore) bestTitleScore = 60;
                } else if (c.indexOf(t) !== -1 || t.indexOf(c) !== -1) {
                    if (25 > bestTitleScore) bestTitleScore = 25;
                }
            }
        }
        score += bestTitleScore;

        if (targetYear && item.year) {
            var diff = Math.abs(item.year - targetYear);
            if (diff === 0) score += 40;
            else if (diff === 1) score += 15;
        }

        return score;
    }

    function rankCandidates(items, movie) {
        var copy = items.slice();
        for (var i = 0; i < copy.length; i++) {
            copy[i].score = scoreCandidate(copy[i], movie);
        }
        copy.sort(function (a, b) {
            return b.score - a.score;
        });
        return copy;
    }

    function extractCvhMeta(html) {
        if (!html || typeof html !== 'string') return null;

        var vpMatch = html.match(/<video-player[^>]+>/i);
        if (vpMatch) {
            var tag = vpMatch[0];
            var titleIdM = tag.match(/data-title-id=["']([^"']+)["']/i);
            var pubM = tag.match(/data-publisher-id=["']([^"']+)["']/i);
            var aggrM = tag.match(/data-aggregator=["']([^"']+)["']/i);
            if (titleIdM && titleIdM[1]) {
                return {
                    pub: (pubM && pubM[1]) ? pubM[1] : '2062',
                    aggr: (aggrM && aggrM[1]) ? aggrM[1] : 'kp',
                    titleId: titleIdM[1]
                };
            }
        }

        var kpMatch = html.match(/[?&]kp=(\d+)/i);
        if (kpMatch && kpMatch[1]) {
            return {
                pub: '2062',
                aggr: 'kp',
                titleId: kpMatch[1]
            };
        }

        return null;
    }

    function getVoiceLabel(item) {
        if (!item) return 'Стандартная озвучка';
        var studio = item.voiceStudio ? String(item.voiceStudio).trim() : '';
        var type = item.voiceType ? String(item.voiceType).trim() : '';
        if (studio && type) return studio + ' (' + type + ')';
        if (studio) return studio;
        if (type) return type;
        return 'Стандартная озвучка';
    }

    function parseJsonSafe(data) {
        if (!data) return null;
        if (typeof data === 'object') return data;
        if (typeof data === 'string') {
            try {
                return JSON.parse(data);
            } catch (e) {
                return null;
            }
        }
        return null;
    }

    function buildQualityMap(sources) {
        var quality = {};
        if (!sources || typeof sources !== 'object') return quality;
        for (var i = 0; i < QUALITY_MAP.length; i++) {
            var entry = QUALITY_MAP[i];
            var url = sources[entry.field];
            if (url && typeof url === 'string' && !quality[entry.label]) {
                quality[entry.label] = url;
            }
        }
        return quality;
    }

    function pickInitialUrl(quality, selectedQuality, preferHls) {
        var keys = Object.keys(quality);
        if (!keys.length) return '';

        if (selectedQuality && selectedQuality !== 'auto' && quality[selectedQuality]) {
            return quality[selectedQuality];
        }
        if (preferHls && quality['HLS']) {
            return quality['HLS'];
        }
        return quality[keys[0]];
    }

    function isSerialPlaylist(playlist) {
        if (!playlist) return false;
        if (playlist.isSerial) return true;
        var items = playlist.items || [];
        for (var i = 0; i < items.length; i++) {
            if (items[i] && (typeof items[i].season !== 'undefined' || typeof items[i].episode !== 'undefined')) {
                return true;
            }
        }
        return false;
    }

    function injectStyles() {
        if (document.getElementById('lordfilm-cvh-style')) return;
        var css = ''
            + '.lordfilm-cvh-item {'
            + '  display: flex;'
            + '  align-items: center;'
            + '  justify-content: space-between;'
            + '  padding: 1.05em 1.2em;'
            + '  margin-bottom: 0.65em;'
            + '  border-radius: 0.65em;'
            + '  background: rgba(255, 255, 255, 0.08);'
            + '  border: 2px solid transparent;'
            + '  transition: background 0.15s ease, border-color 0.15s ease, transform 0.15s ease;'
            + '  cursor: pointer;'
            + '}'
            + '.lordfilm-cvh-item.focus {'
            + '  background: rgba(255, 255, 255, 0.22);'
            + '  border-color: #ffffff;'
            + '  transform: scale(1.008);'
            + '}'
            + '.lordfilm-cvh-item__left {'
            + '  flex: 1;'
            + '  min-width: 0;'
            + '  padding-right: 1em;'
            + '}'
            + '.lordfilm-cvh-item__title {'
            + '  font-size: 1.2em;'
            + '  font-weight: 500;'
            + '  color: #fff;'
            + '  white-space: nowrap;'
            + '  overflow: hidden;'
            + '  text-overflow: ellipsis;'
            + '}'
            + '.lordfilm-cvh-item__meta {'
            + '  display: flex;'
            + '  flex-wrap: wrap;'
            + '  align-items: center;'
            + '  margin-top: 0.35em;'
            + '  font-size: 0.9em;'
            + '  color: rgba(255, 255, 255, 0.72);'
            + '}'
            + '.lordfilm-cvh-item__badge {'
            + '  display: inline-block;'
            + '  padding: 0.2em 0.55em;'
            + '  margin-right: 0.5em;'
            + '  border-radius: 0.35em;'
            + '  background: rgba(255, 255, 255, 0.15);'
            + '  color: #fff;'
            + '  font-size: 0.85em;'
            + '}'
            + '.lordfilm-cvh-item__badge--warn {'
            + '  background: rgba(240, 173, 78, 0.28);'
            + '  color: #ffd58a;'
            + '}'
            + '.lordfilm-cvh-item__right {'
            + '  flex-shrink: 0;'
            + '  text-align: right;'
            + '  font-size: 0.92em;'
            + '  color: rgba(255, 255, 255, 0.85);'
            + '}'
            + '.lordfilm-cvh-item__timeline {'
            + '  margin-top: 0.45em;'
            + '}'
            + '.lordfilm-cvh-empty {'
            + '  padding: 2em 1.2em;'
            + '  font-size: 1.15em;'
            + '  color: rgba(255, 255, 255, 0.75);'
            + '  line-height: 1.45;'
            + '}'
            + '.lordfilm-cvh-empty__title {'
            + '  font-size: 1.3em;'
            + '  color: #fff;'
            + '  margin-bottom: 0.4em;'
            + '}'
            + '.lordfilm-cvh-source-info {'
            + '  padding: 0.4em 0.2em 0.7em 0.2em;'
            + '  font-size: 0.92em;'
            + '  color: rgba(255, 255, 255, 0.65);'
            + '}';
        var style = document.createElement('style');
        style.id = 'lordfilm-cvh-style';
        style.textContent = css;
        document.head.appendChild(style);
    }

    function addSettings() {
        if (!Lampa.SettingsApi) return;

        Lampa.SettingsApi.addComponent({
            component: PLUGIN_ID,
            name: 'LordFilm',
            icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>'
        });

        Lampa.SettingsApi.addParam({
            component: PLUGIN_ID,
            param: {
                name: 'lordfilm_cvh_domain',
                type: 'input',
                values: '',
                default: DEFAULT_DOMAIN
            },
            field: {
                name: 'Домен сайта',
                description: 'Зеркало LordFilm (можно сменить при переезде сайта)'
            },
            onChange: function () {
                if (Lampa.Settings) Lampa.Settings.update();
            }
        });

        Lampa.SettingsApi.addParam({
            component: PLUGIN_ID,
            param: {
                name: 'lordfilm_cvh_prefer_hls',
                type: 'select',
                values: {
                    mp4: 'MP4 (прямой выбор качества)',
                    hls: 'HLS (.m3u8 адаптивный)'
                },
                default: 'mp4'
            },
            field: {
                name: 'Приоритет потока',
                description: 'Какой формат запускать по умолчанию при значении «Авто»'
            }
        });

        Lampa.SettingsApi.addParam({
            component: PLUGIN_ID,
            param: {
                name: 'lordfilm_cvh_player',
                type: 'select',
                values: {
                    default: 'Как в настройках Lampa',
                    lampa: 'Встроенный Lampa Player',
                    android: 'Внешний Android (Vimu и др.)'
                },
                default: 'default'
            },
            field: {
                name: 'Плеер по умолчанию',
                description: 'В каком плеере открывать видео с LordFilm при обычном нажатии'
            }
        });
    }

    function registerManifest() {
        if (!Lampa.Manifest) return;
        var entry = {
            type: 'video',
            version: '1.1.0',
            name: 'LordFilm',
            description: 'Просмотр с dd.lord2026film.ru (CDNVideoHub) без прокси',
            component: PLUGIN_ID
        };
        if (Array.isArray(Lampa.Manifest.plugins)) {
            var exists = false;
            for (var i = 0; i < Lampa.Manifest.plugins.length; i++) {
                if (Lampa.Manifest.plugins[i] && Lampa.Manifest.plugins[i].component === PLUGIN_ID) {
                    exists = true;
                    break;
                }
            }
            if (!exists) Lampa.Manifest.plugins.push(entry);
        } else {
            Lampa.Manifest.plugins = [entry];
        }
    }

    function createComponent(object) {
        var self = this;
        var network = new Lampa.Reguest();
        var explorer = new Lampa.Explorer(object);
        var filter = new Lampa.Filter(object);
        var scroll = new Lampa.Scroll({ mask: true, over: true });

        function setLoader(status) {
            if (self.activity && typeof self.activity.loader === 'function') {
                self.activity.loader(status);
            }
        }

        function toggleActivity() {
            if (self.activity && typeof self.activity.toggle === 'function') {
                self.activity.toggle();
            }
        }

        function isContentController() {
            var enabled = Lampa.Controller && typeof Lampa.Controller.enabled === 'function'
                ? Lampa.Controller.enabled()
                : null;
            return Boolean(enabled && enabled.name === 'content');
        }

        var movie = object.movie || {};
        var domain = getDomain();
        var searchQuery = object.search || movie.title || movie.name || object.search_two || '';
        var triedAltQuery = false;
        var destroyed = false;

        var state = {
            candidates: [],
            candidateIndex: 0,
            playlist: null,
            isSerial: false,
            seasons: [],
            selectedSeason: null,
            voices: [],
            selectedVoice: '',
            selectedQuality: 'auto',
            items: []
        };

        var lastFocus = null;
        var storageKeyPrefix = 'lordfilm_cvh_' + (movie.id || normalizeTitle(searchQuery));

        function loadStored(suffix, fallback) {
            try {
                if (Lampa.Storage) return Lampa.Storage.get(storageKeyPrefix + '_' + suffix, fallback);
            } catch (e) {}
            return fallback;
        }

        function saveStored(suffix, value) {
            try {
                if (Lampa.Storage) Lampa.Storage.set(storageKeyPrefix + '_' + suffix, value);
            } catch (e) {}
        }

        function nativeGet(url, dataType, headers, onSuccess, onError) {
            if (destroyed) return;
            network.native(
                url,
                function (resp) {
                    if (destroyed) return;
                    if (dataType === 'json') {
                        var parsed = parseJsonSafe(resp);
                        if (parsed) onSuccess(parsed);
                        else onError({ responseText: 'Некорректный JSON-ответ' });
                    } else {
                        onSuccess(typeof resp === 'string' ? resp : String(resp || ''));
                    }
                },
                function (err) {
                    if (destroyed) return;
                    onError(err);
                },
                false,
                {
                    dataType: dataType,
                    headers: headers,
                    timeout: 15000
                }
            );
        }

        function isAndroid() {
            try {
                return Boolean(Lampa.Platform && Lampa.Platform.is && Lampa.Platform.is('android'));
            } catch (e) {
                return false;
            }
        }

        function formatError(err, fallback) {
            var base = fallback || 'Ошибка загрузки';
            if (!isAndroid()) {
                return base + '. Режим без прокси работает только в Android / Android TV приложении Lampa (v16+), где доступен нативный HTTP-клиент.';
            }
            if (err && err.status) {
                return base + ' (HTTP ' + err.status + ')';
            }
            if (err && err.responseText) {
                return base + ': ' + String(err.responseText).slice(0, 140);
            }
            return base;
        }

        function showLoading(text) {
            scroll.clear();
            scroll.append($('<div class="lordfilm-cvh-empty"><div class="lordfilm-cvh-empty__title">Загрузка...</div><div>' + (text || 'Подключаемся к ' + domain) + '</div></div>'));
            setLoader(true);
        }

        function showEmpty(title, subtitle) {
            scroll.clear();
            setLoader(false);
            var box = $('<div class="lordfilm-cvh-empty"></div>');
            box.append($('<div class="lordfilm-cvh-empty__title"></div>').text(title || 'Ничего не найдено'));
            if (subtitle) box.append($('<div></div>').text(subtitle));
            scroll.append(box);
            if (isContentController()) {
                Lampa.Controller.collectionSet(scroll.render(), explorer.render(true));
                Lampa.Controller.collectionFocus(filter.render().find('.selector').first()[0] || false, scroll.render(true));
            }
            toggleActivity();
        }

        function updateFilter() {
            var filterItems = [];
            var chosen = [];

            if (state.candidates.length > 1) {
                var pageItems = [];
                for (var c = 0; c < state.candidates.length; c++) {
                    var cand = state.candidates[c];
                    pageItems.push({
                        title: cand.title + (cand.year ? ' (' + cand.year + ')' : ''),
                        subtitle: cand.label || '',
                        index: c,
                        selected: c === state.candidateIndex
                    });
                }
                var activeCand = state.candidates[state.candidateIndex];
                filterItems.push({
                    title: 'Страница сайта',
                    subtitle: activeCand ? (activeCand.ruTitle + (activeCand.year ? ' (' + activeCand.year + ')' : '')) : '',
                    stype: 'page',
                    items: pageItems
                });
            }

            if (state.isSerial && state.seasons.length) {
                var seasonItems = [];
                for (var s = 0; s < state.seasons.length; s++) {
                    var sn = state.seasons[s];
                    seasonItems.push({
                        title: 'Сезон ' + sn,
                        season: sn,
                        selected: sn === state.selectedSeason
                    });
                }
                filterItems.push({
                    title: 'Сезон',
                    subtitle: 'Сезон ' + state.selectedSeason,
                    stype: 'season',
                    items: seasonItems
                });
                chosen.push('С' + state.selectedSeason);
            }

            if (state.isSerial && state.voices.length) {
                var voiceItems = [];
                for (var v = 0; v < state.voices.length; v++) {
                    var vn = state.voices[v];
                    voiceItems.push({
                        title: vn,
                        voice: vn,
                        selected: vn === state.selectedVoice
                    });
                }
                filterItems.push({
                    title: 'Озвучка',
                    subtitle: state.selectedVoice,
                    stype: 'voice',
                    items: voiceItems
                });
                chosen.push(state.selectedVoice);
            }

            var qItems = [];
            for (var q = 0; q < QUALITY_OPTIONS.length; q++) {
                var qVal = QUALITY_OPTIONS[q];
                qItems.push({
                    title: qVal === 'auto' ? 'Авто (макс.)' : qVal,
                    quality: qVal,
                    selected: qVal === state.selectedQuality
                });
            }
            filterItems.push({
                title: 'Качество',
                subtitle: state.selectedQuality === 'auto' ? 'Авто (макс.)' : state.selectedQuality,
                stype: 'quality',
                items: qItems
            });
            if (state.selectedQuality !== 'auto') chosen.push(state.selectedQuality);

            filter.set('filter', filterItems);
            filter.chosen('filter', chosen);
            if (typeof filter.toggle === 'function') filter.toggle();

            if (state.candidates.length > 1 && typeof filter.similar === 'function') {
                var sims = [];
                for (var k = 0; k < state.candidates.length; k++) {
                    sims.push({
                        title: state.candidates[k].title + (state.candidates[k].year ? ' (' + state.candidates[k].year + ')' : ''),
                        index: k
                    });
                }
                filter.similar(sims);
            }
        }

        function computeSerialOptions() {
            var all = (state.playlist && state.playlist.items) ? state.playlist.items : [];
            var seasonMap = {};
            var seasons = [];
            for (var i = 0; i < all.length; i++) {
                var sn = typeof all[i].season !== 'undefined' ? all[i].season : 1;
                if (!seasonMap[sn]) {
                    seasonMap[sn] = true;
                    seasons.push(sn);
                }
            }
            seasons.sort(function (a, b) { return a - b; });
            state.seasons = seasons;

            var storedSeason = loadStored('season', null);
            if (storedSeason !== null && seasonMap[storedSeason]) {
                state.selectedSeason = storedSeason;
            } else if (state.selectedSeason === null || !seasonMap[state.selectedSeason]) {
                state.selectedSeason = seasons.length ? seasons[0] : 1;
            }

            var voiceMap = {};
            var voices = [];
            for (var j = 0; j < all.length; j++) {
                var it = all[j];
                var itSeason = typeof it.season !== 'undefined' ? it.season : 1;
                if (itSeason !== state.selectedSeason) continue;
                var label = getVoiceLabel(it);
                if (!voiceMap[label]) {
                    voiceMap[label] = true;
                    voices.push(label);
                }
            }
            state.voices = voices;

            var storedVoice = loadStored('voice', '');
            if (storedVoice && voiceMap[storedVoice]) {
                state.selectedVoice = storedVoice;
            } else if (!state.selectedVoice || !voiceMap[state.selectedVoice]) {
                state.selectedVoice = voices.length ? voices[0] : '';
            }
        }

        function getTimelineHash(item, voiceLabel) {
            var baseTitle = movie.original_title || movie.original_name || movie.title || movie.name || searchQuery;
            var key = 'lordfilm_cvh|' + baseTitle + '|' + (movie.id || '') + '|' + voiceLabel;
            if (state.isSerial) {
                key += '|s' + (item.season || 1) + 'e' + (item.episode || 1);
            }
            if (Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
                return Lampa.Utils.hash(key);
            }
            return key;
        }

        function fetchVideoQuality(item, onLoaded, onFail) {
            if (!item || !item.vkId) {
                if (Lampa.Noty) Lampa.Noty.show('Не найден идентификатор видеопотока');
                if (onFail) onFail();
                return;
            }

            setLoader(true);
            var apiUrl = CVH_API_BASE + '/video/' + encodeURIComponent(item.vkId);
            var headers = {
                'User-Agent': DEFAULT_UA,
                'Referer': domain + '/',
                'Origin': domain
            };

            nativeGet(
                apiUrl,
                'json',
                headers,
                function (resp) {
                    setLoader(false);
                    if (!resp || !resp.sources) {
                        if (Lampa.Noty) Lampa.Noty.show('Балансер не вернул ссылки на видео');
                        if (onFail) onFail();
                        return;
                    }

                    var quality = buildQualityMap(resp.sources);
                    var qKeys = Object.keys(quality);
                    if (!qKeys.length) {
                        if (Lampa.Noty) Lampa.Noty.show('Нет доступных потоков для этой озвучки');
                        if (onFail) onFail();
                        return;
                    }

                    onLoaded(quality);
                },
                function (err) {
                    setLoader(false);
                    if (Lampa.Noty) Lampa.Noty.show(formatError(err, 'Не удалось получить поток видео'));
                    if (onFail) onFail();
                }
            );
        }

        function launchPlayback(item, voiceLabel, displayTitle, quality, opts) {
            opts = opts || {};
            var chosenQuality = opts.forcedQuality || (state.selectedQuality !== 'auto' ? state.selectedQuality : '');
            var streamUrl = pickInitialUrl(quality, chosenQuality || 'auto', getPreferHls());
            var mode = (opts.playerMode && opts.playerMode !== 'default') ? opts.playerMode : getDefaultPlayer();

            var playQuality = quality;
            if (chosenQuality && quality[chosenQuality]) {
                if (mode === 'android') {
                    playQuality = {};
                    playQuality[chosenQuality] = quality[chosenQuality];
                } else {
                    try {
                        if (Lampa.Storage) Lampa.Storage.set('video_quality_default', chosenQuality);
                    } catch (e) {}
                }
            }

            var hash = getTimelineHash(item, voiceLabel);
            var timeline = Lampa.Timeline && typeof Lampa.Timeline.view === 'function'
                ? Lampa.Timeline.view(hash)
                : { hash: hash, time: 0, duration: 0, percent: 0 };

            var playObj = {
                title: displayTitle,
                url: streamUrl,
                quality: playQuality,
                timeline: timeline
            };

            if (mode === 'lampa' || mode === 'android') {
                playObj.launch_player = mode;
                if (Lampa.Player && typeof Lampa.Player.runas === 'function') {
                    Lampa.Player.runas(mode);
                }
            }

            if (Lampa.Player) {
                Lampa.Player.play(playObj);
                if (typeof Lampa.Player.playlist === 'function') {
                    Lampa.Player.playlist([playObj]);
                }
            }
        }

        function playItem(item, voiceLabel, displayTitle, opts) {
            fetchVideoQuality(item, function (quality) {
                launchPlayback(item, voiceLabel, displayTitle, quality, opts);
            });
        }

        function openQualityPicker(item, voiceLabel, displayTitle, playerMode, returnController) {
            var targetLabel = playerMode === 'lampa'
                ? 'Lampa Player'
                : (playerMode === 'android' ? 'Vimu / внешний' : 'Плеер по умолчанию');

            fetchVideoQuality(
                item,
                function (quality) {
                    var keys = Object.keys(quality);
                    var items = [];
                    for (var i = 0; i < keys.length; i++) {
                        items.push({
                            title: keys[i],
                            subtitle: targetLabel,
                            qualityKey: keys[i]
                        });
                    }

                    if (!Lampa.Select || typeof Lampa.Select.show !== 'function') {
                        launchPlayback(item, voiceLabel, displayTitle, quality, { playerMode: playerMode });
                        return;
                    }

                    Lampa.Select.show({
                        title: 'Выберите качество',
                        items: items,
                        onBack: function () {
                            if (Lampa.Controller) Lampa.Controller.toggle(returnController);
                        },
                        onSelect: function (q) {
                            if (Lampa.Select && typeof Lampa.Select.close === 'function') Lampa.Select.close();
                            if (Lampa.Controller) Lampa.Controller.toggle(returnController);
                            launchPlayback(item, voiceLabel, displayTitle, quality, {
                                playerMode: playerMode,
                                forcedQuality: q.qualityKey
                            });
                        }
                    });
                },
                function () {
                    if (Lampa.Controller) Lampa.Controller.toggle(returnController);
                }
            );
        }

        function openItemMenu(item, voiceLabel, displayTitle) {
            if (!Lampa.Select || typeof Lampa.Select.show !== 'function') {
                playItem(item, voiceLabel, displayTitle);
                return;
            }

            var enabled = (Lampa.Controller && typeof Lampa.Controller.enabled === 'function' && Lampa.Controller.enabled())
                ? Lampa.Controller.enabled().name
                : 'content';
            var hash = getTimelineHash(item, voiceLabel);
            var tlView = (Lampa.Timeline && typeof Lampa.Timeline.view === 'function')
                ? Lampa.Timeline.view(hash)
                : { hash: hash, time: 0, duration: 0, percent: 0 };
            var isWatched = Boolean(tlView && tlView.percent >= 90);

            var menu = [
                {
                    title: 'Смотреть в Lampa Player',
                    subtitle: 'Встроенный плеер (выбор качества внутри)',
                    action: 'play_lampa'
                },
                {
                    title: 'Смотреть в Vimu / внешнем плеере',
                    subtitle: 'Внешний Android-плеер',
                    action: 'play_android'
                },
                {
                    title: 'Выбрать качество (Lampa Player)',
                    subtitle: 'Показать доступные разрешения',
                    action: 'quality_lampa'
                },
                {
                    title: 'Выбрать качество (Vimu / внешний)',
                    subtitle: 'Запустить нужное качество во внешнем плеере',
                    action: 'quality_android'
                },
                {
                    title: isWatched ? 'Сбросить отметку просмотра' : 'Отметить просмотренным',
                    action: isWatched ? 'unmark_watched' : 'mark_watched'
                }
            ];

            Lampa.Select.show({
                title: voiceLabel,
                items: menu,
                onBack: function () {
                    if (Lampa.Controller) Lampa.Controller.toggle(enabled);
                },
                onSelect: function (a) {
                    if (!a || !a.action) {
                        if (Lampa.Controller) Lampa.Controller.toggle(enabled);
                        return;
                    }

                    if (a.action === 'play_lampa') {
                        if (Lampa.Controller) Lampa.Controller.toggle(enabled);
                        playItem(item, voiceLabel, displayTitle, { playerMode: 'lampa' });
                    } else if (a.action === 'play_android') {
                        if (Lampa.Controller) Lampa.Controller.toggle(enabled);
                        playItem(item, voiceLabel, displayTitle, { playerMode: 'android' });
                    } else if (a.action === 'quality_lampa') {
                        openQualityPicker(item, voiceLabel, displayTitle, 'lampa', enabled);
                    } else if (a.action === 'quality_android') {
                        openQualityPicker(item, voiceLabel, displayTitle, 'android', enabled);
                    } else if (a.action === 'mark_watched' || a.action === 'unmark_watched') {
                        if (Lampa.Timeline && typeof Lampa.Timeline.update === 'function') {
                            Lampa.Timeline.update({
                                hash: hash,
                                percent: a.action === 'mark_watched' ? 100 : 0,
                                time: 0,
                                duration: 0
                            });
                        }
                        if (Lampa.Controller) Lampa.Controller.toggle(enabled);
                        renderList();
                    }
                }
            });
        }

        function renderList() {
            scroll.clear();
            setLoader(false);

            var all = (state.playlist && state.playlist.items) ? state.playlist.items : [];
            if (!all.length) {
                showEmpty('На сайте нет видео в первом плеере', 'Попробуйте выбрать другую страницу сайта или уточнить поиск через фильтр.');
                return;
            }

            var activeCand = state.candidates[state.candidateIndex];
            if (activeCand) {
                var infoText = 'Источник: ' + activeCand.title + (activeCand.year ? ' (' + activeCand.year + ')' : '');
                if (activeCand.label) infoText += ' · ' + activeCand.label;
                scroll.append($('<div class="lordfilm-cvh-source-info"></div>').text(infoText));
            }

            var listItems = [];
            if (state.isSerial) {
                for (var i = 0; i < all.length; i++) {
                    var ep = all[i];
                    var epSeason = typeof ep.season !== 'undefined' ? ep.season : 1;
                    var epVoice = getVoiceLabel(ep);
                    if (epSeason === state.selectedSeason && epVoice === state.selectedVoice) {
                        listItems.push(ep);
                    }
                }
                listItems.sort(function (a, b) {
                    return (a.episode || 0) - (b.episode || 0);
                });
            } else {
                listItems = all.slice();
            }

            state.items = listItems;

            if (!listItems.length) {
                showEmpty('Нет серий для выбранного сезона и озвучки', 'Выберите другую озвучку или сезон в меню фильтра.');
                return;
            }

            var baseTitle = (movie.title || movie.name || (state.playlist && state.playlist.titleName) || searchQuery);
            var firstNode = null;

            for (var k = 0; k < listItems.length; k++) {
                (function (item) {
                    var voiceLabel = getVoiceLabel(item);
                    var rowTitle = state.isSerial
                        ? ('Сезон ' + (item.season || 1) + ' · Серия ' + (item.episode || 1))
                        : voiceLabel;
                    var playTitle = state.isSerial
                        ? (baseTitle + ' — S' + (item.season || 1) + 'E' + (item.episode || 1) + ' (' + voiceLabel + ')')
                        : (baseTitle + ' — ' + voiceLabel);

                    var el = $('<div class="lordfilm-cvh-item selector"></div>');
                    var left = $('<div class="lordfilm-cvh-item__left"></div>');
                    left.append($('<div class="lordfilm-cvh-item__title"></div>').text(rowTitle));

                    var meta = $('<div class="lordfilm-cvh-item__meta"></div>');
                    meta.append($('<span class="lordfilm-cvh-item__badge"></span>').text(state.isSerial ? voiceLabel : 'CDNVideoHub'));
                    if (item.belowBetterQuality) {
                        meta.append($('<span class="lordfilm-cvh-item__badge lordfilm-cvh-item__badge--warn"></span>').text('Есть качество лучше'));
                    }
                    left.append(meta);

                    var hash = getTimelineHash(item, voiceLabel);
                    if (Lampa.Timeline && typeof Lampa.Timeline.render === 'function' && typeof Lampa.Timeline.view === 'function') {
                        var tlView = Lampa.Timeline.view(hash);
                        if (tlView && tlView.percent > 0) {
                            left.append($('<div class="lordfilm-cvh-item__timeline"></div>').append(Lampa.Timeline.render(tlView)));
                        }
                    }

                    var right = $('<div class="lordfilm-cvh-item__right"></div>').text(
                        state.selectedQuality === 'auto' ? 'Авто качество' : state.selectedQuality
                    );

                    el.append(left).append(right);

                    el.on('hover:focus', function () {
                        lastFocus = el[0];
                        scroll.update(el, true);
                    });

                    el.on('hover:enter', function () {
                        lastFocus = el[0];
                        playItem(item, voiceLabel, playTitle);
                    });

                    el.on('hover:long', function () {
                        lastFocus = el[0];
                        openItemMenu(item, voiceLabel, playTitle);
                    });

                    if (!firstNode) firstNode = el[0];
                    scroll.append(el);
                })(listItems[k]);
            }

            if (isContentController()) {
                Lampa.Controller.collectionSet(scroll.render(), explorer.render(true));
                Lampa.Controller.collectionFocus(lastFocus || firstNode || false, scroll.render(true));
            }
            toggleActivity();
        }

        function loadPlaylist(meta) {
            showLoading('Загружаем список озвучек и серий...');
            var plUrl = CVH_API_BASE + '/playlist?pub=' + encodeURIComponent(meta.pub)
                + '&aggr=' + encodeURIComponent(meta.aggr)
                + '&id=' + encodeURIComponent(meta.titleId);

            nativeGet(
                plUrl,
                'json',
                {
                    'User-Agent': DEFAULT_UA,
                    'Referer': domain + '/',
                    'Origin': domain
                },
                function (playlist) {
                    if (!playlist || !Array.isArray(playlist.items) || !playlist.items.length) {
                        showEmpty('Плеер не содержит видео', 'Возможно, фильм ещё не добавлен в первый плеер на сайте.');
                        return;
                    }
                    state.playlist = playlist;
                    state.isSerial = isSerialPlaylist(playlist);
                    if (state.isSerial) {
                        computeSerialOptions();
                    } else {
                        state.seasons = [];
                        state.voices = [];
                    }
                    lastFocus = null;
                    updateFilter();
                    renderList();
                },
                function (err) {
                    showEmpty('Не удалось загрузить плейлист', formatError(err, 'Ошибка обращения к CDNVideoHub'));
                }
            );
        }

        function loadPage(index) {
            if (!state.candidates[index]) {
                showEmpty('Страница не найдена', 'Попробуйте уточнить название в фильтре.');
                return;
            }
            state.candidateIndex = index;
            var cand = state.candidates[index];
            showLoading('Открываем страницу: ' + cand.title);
            updateFilter();

            nativeGet(
                cand.url,
                'text',
                {
                    'User-Agent': DEFAULT_UA,
                    'Referer': domain + '/'
                },
                function (html) {
                    var meta = extractCvhMeta(html);
                    if (!meta) {
                        showEmpty('Первый плеер (CDNVideoHub) не найден', 'На этой странице отсутствует блок CDNVideoHub. Попробуйте выбрать другую страницу сайта в фильтре.');
                        return;
                    }
                    loadPlaylist(meta);
                },
                function (err) {
                    showEmpty('Не удалось открыть страницу фильма', formatError(err, 'Ошибка загрузки ' + cand.url));
                }
            );
        }

        function doSearch(query) {
            domain = getDomain();
            searchQuery = String(query || '').trim();
            if (!searchQuery) {
                showEmpty('Пустой поисковый запрос', 'Укажите название фильма через кнопку «Поиск» в фильтре.');
                return;
            }

            showLoading('Ищем «' + searchQuery + '» на ' + domain + '...');
            var searchUrl = domain + '/index.php?do=search&subaction=search&story=' + encodeURIComponent(searchQuery);

            nativeGet(
                searchUrl,
                'text',
                {
                    'User-Agent': DEFAULT_UA,
                    'Referer': domain + '/'
                },
                function (html) {
                    var found = parseSearchResults(html, domain);
                    if (!found.length) {
                        var altQuery = String(object.search_two || movie.original_title || movie.original_name || '').trim();
                        if (!triedAltQuery && altQuery && normalizeTitle(altQuery) !== normalizeTitle(searchQuery)) {
                            triedAltQuery = true;
                            doSearch(altQuery);
                            return;
                        }
                        state.candidates = [];
                        updateFilter();
                        showEmpty('На сайте ничего не найдено', 'Запрос: «' + searchQuery + '». Попробуйте уточнить название в фильтре.');
                        return;
                    }

                    state.candidates = rankCandidates(found, movie);
                    state.candidateIndex = 0;
                    updateFilter();
                    loadPage(0);
                },
                function (err) {
                    showEmpty('Не удалось выполнить поиск', formatError(err, 'Ошибка подключения к ' + domain));
                }
            );
        }

        filter.onSearch = function (value) {
            triedAltQuery = true;
            Lampa.Activity.replace({
                search: value,
                clarification: true
            });
            doSearch(value);
        };

        filter.onBack = function () {
            startController();
        };

        filter.onSelect = function (type, a, b) {
            if (type !== 'filter' || !a || !b) return;

            if (a.stype === 'page') {
                if (typeof b.index === 'number' && b.index !== state.candidateIndex) {
                    if (Lampa.Select && typeof Lampa.Select.close === 'function') Lampa.Select.close();
                    loadPage(b.index);
                    startController();
                }
            } else if (a.stype === 'season') {
                state.selectedSeason = b.season;
                saveStored('season', b.season);
                computeSerialOptions();
                lastFocus = null;
                updateFilter();
                renderList();
            } else if (a.stype === 'voice') {
                state.selectedVoice = b.voice;
                saveStored('voice', b.voice);
                lastFocus = null;
                updateFilter();
                renderList();
            } else if (a.stype === 'quality') {
                state.selectedQuality = b.quality;
                updateFilter();
                renderList();
            }
        };

        function startController() {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), explorer.render(true));
                    Lampa.Controller.collectionFocus(lastFocus || false, scroll.render(true));
                },
                up: function () {
                    if (typeof Navigator !== 'undefined' && Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () {
                    if (typeof Navigator !== 'undefined' && Navigator.canmove('down')) Navigator.move('down');
                },
                left: function () {
                    if (typeof Navigator !== 'undefined' && Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                right: function () {
                    if (typeof Navigator !== 'undefined' && Navigator.canmove('right')) Navigator.move('right');
                },
                back: function () {
                    Lampa.Activity.backward();
                }
            });
            Lampa.Controller.toggle('content');
        }

        this.create = function () {
            injectStyles();
            explorer.appendHead(filter.render());
            explorer.appendFiles(scroll.render());
            if (typeof scroll.minus === 'function') {
                scroll.minus(explorer.render().find('.explorer__files-head'));
            }
            filter.render().find('.selector').on('hover:focus', function (e) {
                lastFocus = e.target;
            });
            updateFilter();
            doSearch(searchQuery);
            return this.render();
        };

        this.start = function () {
            startController();
        };

        this.pause = function () {};
        this.stop = function () {};

        this.render = function () {
            return explorer.render();
        };

        this.destroy = function () {
            destroyed = true;
            network.clear();
            filter.destroy();
            scroll.destroy();
            explorer.destroy();
        };
    }

    function attachFullButton() {
        Lampa.Listener.follow('full', function (e) {
            if (e.type !== 'complite') return;
            var movie = e.data && e.data.movie;
            if (!movie) return;

            var render = e.object && e.object.activity && e.object.activity.render ? e.object.activity.render() : null;
            if (!render || !render.length) return;

            render.find('.lordfilm-cvh--button').remove();

            var btn = $(
                '<div class="full-start__button selector view--online lordfilm-cvh--button" data-subtitle="LordFilm">'
                + '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>'
                + '<span>LordFilm</span>'
                + '</div>'
            );

            btn.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'LordFilm',
                    component: PLUGIN_ID,
                    search: movie.title || movie.name || '',
                    search_one: movie.title || movie.name || '',
                    search_two: movie.original_title || movie.original_name || '',
                    movie: movie,
                    page: 1
                });
            });

            var container = render.find('.full-start-new__buttons');
            if (!container.length) container = render.find('.full-start__buttons');
            if (!container.length) return;

            var torrentBtn = container.find('.view--torrent');
            if (torrentBtn.length) {
                torrentBtn.after(btn);
            } else {
                var playBtn = container.find('.button--play');
                if (playBtn.length) playBtn.after(btn);
                else container.prepend(btn);
            }
        });
    }

    function init() {
        registerManifest();
        addSettings();
        Lampa.Component.add(PLUGIN_ID, createComponent);
        attachFullButton();
    }

    if (window.appready) {
        init();
    } else if (window.Lampa && Lampa.Listener) {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') init();
        });
    }
})();
