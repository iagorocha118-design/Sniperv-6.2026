module.exports = async function handler(req, res) {
  const API_KEY = "529d9a43e8873eb96259f4af51356181";
  const ESPN_LEAGUES = ['bra.1','arg.1','eng.1','eng.2','esp.1','esp.2','ita.1','ita.2','ger.1','ger.2','fra.1','fra.2','por.1','ned.1','bel.1','tur.1','sco.1'];

  async function j(url, headers) {
    const r = await fetch(url, { headers: headers || {} });
    if (!r.ok) throw new Error('falhou');
    return r.json();
  }

  function todayISO() {
    const d = new Date();
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function trendFromStats(gf, ga) {
    if (gf == null || ga == null) return 'weak';
    if (gf >= 30 && ga >= 25) return 'balanced';
    if (gf >= 30 && ga < 20) return 'scores_only';
    if (gf < 25 && ga >= 25) return 'concedes_only';
    return 'weak';
  }

  function classifyLeague(name) {
    const s = String(name || '').toLowerCase();
    if (s.includes('tercera') || s.includes('regional') || s.includes('oberliga') || s.includes('reserve') || s.includes('u19') || s.includes('u20')) return 'small';
    if (s.includes('premier') || s.includes('serie a') || s.includes('laliga') || s.includes('bundesliga')) return 'big';
    return 'normal';
  }

  function h2hGuess(gfH, gaH, gfA, gaA) {
    if ([gfH, gaH, gfA, gaA].some(function(v){ return v == null; })) return 'neutral';
    if (gfH >= 35 && gaH >= 25 && gfA >= 35 && gaA >= 25) return 'good';
    if ((gaH < 18 && gfA < 25) || (gaA < 18 && gfH < 25)) return 'bad';
    return 'neutral';
  }

  async function fetchFixturesToday() {
    const d = await j('https://v3.football.api-sports.io/fixtures?date=' + todayISO(), { 'x-apisports-key': API_KEY });
    return (d.response || []).filter(function(f){
      const s = (((f||{}).fixture||{}).status||{}).short || '';
      return s === 'NS' || s === 'TBD';
    });
  }

  async function fetchLeagueStandings(league, season) {
    try {
      const d = await j('https://v3.football.api-sports.io/standings?league=' + league + '&season=' + season, { 'x-apisports-key': API_KEY });
      return (((((d.response || [])[0] || {}).league || {}).standings || [])[0]) || [];
    } catch (e) {
      return [];
    }
  }

  async function fetchOddsForFixture(fixtureId) {
    try {
      const d = await j('https://v3.football.api-sports.io/odds?fixture=' + fixtureId, { 'x-apisports-key': API_KEY });
      const bookmakers = ((((d.response || [])[0] || {}).bookmakers) || []);
      for (const b of bookmakers) {
        for (const bet of (b.bets || [])) {
          if (String(bet.name).toLowerCase().includes('match winner') || bet.id === 1) {
            const vals = bet.values || [];
            const home = vals.find(function(v){ return v.value === 'Home' || v.value === '1'; });
            const away = vals.find(function(v){ return v.value === 'Away' || v.value === '2'; });
            if (home && away) return { oddHome: Number(home.odd), oddAway: Number(away.odd) };
          }
        }
      }
      return { oddHome: null, oddAway: null };
    } catch (e) {
      return { oddHome: null, oddAway: null };
    }
  }

  async function fetchApiGames() {
    const fixtures = await fetchFixturesToday();
    const standingsCache = new Map();
    const out = [];

    for (const f of fixtures.slice(0, 40)) {
      const leagueId = (((f||{}).league||{}).id);
      const season = (((f||{}).league||{}).season);
      const cacheKey = String(leagueId) + '-' + String(season);
      if (!standingsCache.has(cacheKey)) {
        standingsCache.set(cacheKey, await fetchLeagueStandings(leagueId, season));
      }
      const table = standingsCache.get(cacheKey) || [];
      const homeId = ((((f||{}).teams||{}).home||{}).id);
      const awayId = ((((f||{}).teams||{}).away||{}).id);
      const homeRow = table.find(function(r){ return (((r||{}).team||{}).id) === homeId; });
      const awayRow = table.find(function(r){ return (((r||{}).team||{}).id) === awayId; });
      const odds = await fetchOddsForFixture((((f||{}).fixture||{}).id));

      const gfHome = (((((homeRow||{}).all||{}).goals||{}).for) ?? null);
      const gaHome = (((((homeRow||{}).all||{}).goals||{}).against) ?? null);
      const gfAway = (((((awayRow||{}).all||{}).goals||{}).for) ?? null);
      const gaAway = (((((awayRow||{}).all||{}).goals||{}).against) ?? null);

      out.push({
        league: (((f||{}).league||{}).name) || 'Liga',
        home: ((((f||{}).teams||{}).home||{}).name) || 'Casa',
        away: ((((f||{}).teams||{}).away||{}).name) || 'Fora',
        leagueType: classifyLeague((((f||{}).league||{}).name)),
        oddHome: odds.oddHome,
        oddAway: odds.oddAway,
        posHome: ((homeRow||{}).rank ?? null),
        posAway: ((awayRow||{}).rank ?? null),
        gfHome: gfHome,
        gaHome: gaHome,
        gfAway: gfAway,
        gaAway: gaAway,
        h2h: h2hGuess(gfHome, gaHome, gfAway, gaAway),
        homeTrend: trendFromStats(gfHome, gaHome),
        awayTrend: trendFromStats(gfAway, gaAway)
      });
    }
    return out;
  }

  async function fetchEspnFallback() {
    const out = [];
    for (const league of ESPN_LEAGUES) {
      try {
        const d = await j('https://site.api.espn.com/apis/site/v2/sports/soccer/' + league + '/scoreboard?dates=' + todayISO().replace(/-/g,'') + '&lang=pt');
        for (const e of (d.events || [])) {
          const comp = (e.competitions || [])[0] || {};
          const c = comp.competitors || [];
          const home = c.find(function(x){ return x.homeAway === 'home'; }) || c[0] || {};
          const away = c.find(function(x){ return x.homeAway === 'away'; }) || c[1] || {};
          const status = (((e.status||{}).type||{}).state) || (((comp.status||{}).type||{}).state) || '';
          if (String(status).toLowerCase() === 'pre') {
            out.push({
              league: ((e.league||{}).name) || ((comp.league||{}).name) || 'Liga',
              home: (((home||{}).team||{}).displayName) || 'Casa',
              away: (((away||{}).team||{}).displayName) || 'Fora',
              leagueType: classifyLeague(((e.league||{}).name) || ((comp.league||{}).name)),
              oddHome: null,
              oddAway: null,
              posHome: null,
              posAway: null,
              gfHome: null,
              gaHome: null,
              gfAway: null,
              gaAway: null,
              h2h: 'neutral',
              homeTrend: 'weak',
              awayTrend: 'weak'
            });
          }
        }
      } catch (e) {}
    }
    return out;
  }

  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const apiGames = await fetchApiGames();
    let games = apiGames.slice();
    let source = 'API-Football';
    let notice = 'API principal: ' + apiGames.length + ' jogo(s).';

    if (apiGames.length < 8) {
      const espnGames = await fetchEspnFallback();
      const keys = new Set(apiGames.map(function(g){ return g.league + '|' + g.home + '|' + g.away; }));
      for (const g of espnGames) {
        const k = g.league + '|' + g.home + '|' + g.away;
        if (!keys.has(k)) games.push(g);
      }
      if (espnGames.length) {
        source = 'API-Football + ESPN';
        notice = 'API principal: ' + apiGames.length + ' jogo(s). Fallback ESPN adicionou ' + espnGames.length + ' item(ns). Jogos com dado parcial podem virar oportunidade, não 0:0 fake.';
      }
    }

    if (!games.length) {
      games = [
        {league:'ESPANHA: TERCERA RFEF - GRUPO 13',home:'Molinense',away:'UCAM Murcia B',leagueType:'small',oddHome:2.70,oddAway:2.49,posHome:3,posAway:5,gfHome:40,gaHome:29,gfAway:44,gaAway:30,h2h:'good',homeTrend:'balanced',awayTrend:'balanced'},
        {league:'ESPANHA: TERCERA RFEF - GRUPO 11',home:'Son Cladera',away:'Collerense',leagueType:'small',oddHome:2.64,oddAway:2.58,posHome:14,posAway:17,gfHome:34,gaHome:50,gfAway:33,gaAway:55,h2h:'good',homeTrend:'balanced',awayTrend:'balanced'}
      ];
      source = 'Exemplos automáticos';
      notice = 'API e fallback não retornaram jogos. Carregando exemplos para não ficar vazio.';
    }

    res.status(200).json({ source: source, notice: notice, games: games });
  } catch (e) {
    res.status(200).json({
      source: 'Exemplos automáticos',
      notice: 'Falha na busca automática. Carregando exemplos para não ficar vazio.',
      games: [
        {league:'ESPANHA: TERCERA RFEF - GRUPO 13',home:'Molinense',away:'UCAM Murcia B',leagueType:'small',oddHome:2.70,oddAway:2.49,posHome:3,posAway:5,gfHome:40,gaHome:29,gfAway:44,gaAway:30,h2h:'good',homeTrend:'balanced',awayTrend:'balanced'},
        {league:'ESPANHA: TERCERA RFEF - GRUPO 11',home:'Son Cladera',away:'Collerense',leagueType:'small',oddHome:2.64,oddAway:2.58,posHome:14,posAway:17,gfHome:34,gaHome:50,gfAway:33,gaAway:55,h2h:'good',homeTrend:'balanced',awayTrend:'balanced'}
      ]
    });
  }
};
