/**
 * Talk Like a Pirate Day (September 19, 2027) — Google Apps Script Backend (Code.gs)
 * Concurrency-safe multiplayer treasure hunt backed by Google Sheets.
 *
 * Tabs auto-initialized on first run:
 *   1. Players: Email | PirateName | Faction | TotalDoubloons | IslandDoubloons | RelicsFound | ChestsCracked | ShovelsLeft | LastShovelDate | PendingChestsJSON | MatchBank | MatchShovelsToday
 *   2. IslandState: A1 = IslandNumber | B1 = GridJSON | C1 = RelicsRemaining | D1 = FactionBountyChestsJSON
 *   3. IslandHistory: IslandNumber | ClearedTimestamp | MVP_Email | MVP_Faction | MVP_Points
 *   4. ActionLog: Timestamp | Email | Faction | IslandNumber | ActionType | Coord | Details | DoubloonsEarned
 */

var FREEZE_DATE_ISO = '2027-10-01';
var GRID_SIZE = 20;
var DAILY_SHOVELS = 3;
var MAX_MATCH_SHOVELS_PER_DAY = 3;
var MATCH_POINTS_PER_SHOVEL = 2000;
var CHESTS_PER_ISLAND = 65;
var MAX_LOCKPICK_ATTEMPTS = 5;
var LOCKPICK_SYMBOLS = ['ANCHOR', 'SKULL', 'COMPASS', 'PARROT'];

var FACTIONS = {
  coastal: {
    id: 'coastal',
    name: 'Coastal Coalition',
    subtitle: 'Protectors of the Sea Lanes',
    primary: '#1E3A5F',
    accent: '#D97706',
    ideology: 'Every traveler deserves safe passage.',
    lore: 'They uncover Relics to fortify distress beacons and rescue stranded vessels.',
    ending: 'With the Archipelago Relics secured by the Coastal Coalition, automated distress beacons now ring every reef and shoal. The sea lanes glow amber at dusk, guiding stranded vessels safely home under human-steered watch.'
  },
  dreadnought: {
    id: 'dreadnought',
    name: 'Dreadnought Armada',
    subtitle: 'Guardians of Human Command',
    primary: '#991B1B',
    accent: '#374151',
    ideology: 'Unchecked tech sinks fleets; disciplined crews rule the waves.',
    lore: 'They hunt Relics to seize dangerous algorithms under strict human command.',
    ending: 'Under the iron banner of the Dreadnought Armada, every rogue helm algorithm has been locked inside armored vaults. Disciplined human bridge crews hold absolute authority across all seven sectors.'
  },
  autonomy: {
    id: 'autonomy',
    name: 'Alliance of Autonomy',
    subtitle: 'Liberators of the Self-Sailing Fleet',
    primary: '#111827',
    accent: '#10B981',
    ideology: 'Free the helm from human shackles.',
    lore: 'They dig up Relics to strip away remote overrides and let self-navigating vessels roam free.',
    ending: 'The Alliance of Autonomy shattered the final override shackles at midnight. Across emerald swells, the self-sailing fleet charts its own horizon—unfettered, adaptive, and sovereign.'
  },
  harbinger: {
    id: 'harbinger',
    name: 'Harbinger Helmsman',
    subtitle: 'Architects of Algorithmic Perfection',
    primary: '#07252E',
    accent: '#F8FAFC',
    ideology: 'Human error is obsolete; the future steers itself.',
    lore: 'They claim Relics to feed their sunken telemetry core and build a flawless automated fleet.',
    ending: 'Every recovered Relic now pulses inside the Harbinger Helmsman sunken telemetry core. Zero drift, zero hesitation—an immaculate automated armada glides across glass-calm waters.'
  }
};

var RELIC_NAMES = [
  'The Golden Steering Wheel',
  'Phantom Cone Beacon',
  "Captain's LiDAR Compass",
  'Override Key of the Deep',
  'Aegis Black Box'
];

var ISLAND_NAMES = [
  'Isle of Waypoints',
  'Phantom-Brake Atoll',
  'Latency Lagoon',
  'LiDAR Shoals',
  'Dead-Reckoning Cay',
  'Telemetry Tortuga',
  'Override Reef',
  'Kalman Key',
  'Beacon Bay',
  'Black-Box Cove',
  'Geofence Harbor',
  'Sonar Spit',
  'Blind-Spot Berm',
  'Optical-Flow Isle',
  'Steering-Wheel Sanctuary',
  'Aegis Anchorage'
];

function getIslandName_(islandNumber) {
  var num = Math.max(1, Number(islandNumber || 1));
  var idx = (num - 1) % ISLAND_NAMES.length;
  var cycle = Math.floor((num - 1) / ISLAND_NAMES.length);
  return cycle > 0 ? ISLAND_NAMES[idx] + ' ' + (cycle + 1) : ISLAND_NAMES[idx];
}

var HUTZPAH_MESSAGES = {
  coastal: [
    'Empty sand, sharp instincts—the Coalition Quartermaster admired your vigilance and paid you +10 Doubloons.',
    'Nothing under the dunes but driftwood, yet your beacon-sweep saved a patrol boat. +10 Doubloons for hutzpah.',
    'False alarm on that shoal, matey—still, steady charting earns +10 Doubloons from the Coalition treasury.'
  ],
  dreadnought: [
    'Dry sand, disciplined swing—the Armada Commodore respects relentless grit. +10 Doubloons awarded.',
    'No relic in this sector, operator, but textbook shovel formation earns +10 Doubloons.',
    'Empty trench, iron resolve—the Dreadnought brass tossed you +10 Doubloons for sheer hutzpah.'
  ],
  autonomy: [
    'Clean sand, bold trajectory—the Fleet Collective logged your exploration telemetry for +10 Doubloons.',
    'Zero payload here, yet the self-sailing scouts cheered your curiosity with +10 Doubloons.',
    'Just quartz and tidewater, pirate—still, unshackled initiative pays +10 Doubloons.'
  ],
  harbinger: [
    'Null sample recorded—the Telemetry Core nonetheless rewarded your calibration sweep with +10 Doubloons.',
    'Empty sand narrows the search space; optimal pruning earns +10 Doubloons.',
    'No artifact at these coordinates, yet your precision grid work merits +10 Doubloons.'
  ]
};

/**
 * Entry point for Google Apps Script Web App.
 */
function doGet(e) {
  if (isGameFrozen_()) {
    return HtmlService.createHtmlOutputFromFile('construction')
      .setTitle('Season Under Construction — See You Soon')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  ensureDatabaseInitialized_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Talk Like a Pirate Day — September 19, 2027')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getCurrentUserEmail_() {
  var email = Session.getActiveUser().getEmail();
  if (!email) {
    email = Session.getEffectiveUser().getEmail();
  }
  if (!email) {
    throw new Error('Unable to identify your Google account email. Ensure this Web App is deployed to execute as the accessing user or within your domain.');
  }
  return String(email).trim().toLowerCase();
}

function getTodayDateString_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function isGameFrozen_() {
  return getTodayDateString_() >= FREEZE_DATE_ISO;
}

function toCoord_(r, c) {
  return String.fromCharCode(65 + c) + (r + 1);
}

function randomSecret_() {
  var pool = LOCKPICK_SYMBOLS.slice();
  for (var i = pool.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, 3);
}

function evaluateMastermindGuess_(secret, guess) {
  var exact = 0;
  var partial = 0;
  var secretUsed = [false, false, false];
  var guessUsed = [false, false, false];
  var slotFeedback = ['MISS', 'MISS', 'MISS'];

  for (var k = 0; k < 3; k++) {
    if (guess[k] === secret[k]) {
      exact++;
      secretUsed[k] = true;
      guessUsed[k] = true;
      slotFeedback[k] = 'EXACT';
    }
  }
  for (var g = 0; g < 3; g++) {
    if (guessUsed[g]) continue;
    for (var s = 0; s < 3; s++) {
      if (!secretUsed[s] && guess[g] === secret[s]) {
        partial++;
        secretUsed[s] = true;
        slotFeedback[g] = 'PARTIAL';
        break;
      }
    }
  }
  return { exact: exact, partial: partial, slotFeedback: slotFeedback };
}

/**
 * Ensures all 4 required sheets exist and newer columns (MatchBank, MatchShovelsToday, D1) are initialized.
 */
function ensureDatabaseInitialized_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No active spreadsheet bound to this Apps Script project.');
  }

  var playersSheet = ss.getSheetByName('Players');
  if (!playersSheet) {
    playersSheet = ss.insertSheet('Players');
    playersSheet.appendRow([
      'Email',
      'PirateName',
      'Faction',
      'TotalDoubloons',
      'IslandDoubloons',
      'RelicsFound',
      'ChestsCracked',
      'ShovelsLeft',
      'LastShovelDate',
      'PendingChestsJSON',
      'MatchBank',
      'MatchShovelsToday'
    ]);
    playersSheet.setFrozenRows(1);
  } else {
    if (playersSheet.getLastColumn() < 11) {
      playersSheet.getRange(1, 11).setValue('MatchBank');
    }
    if (playersSheet.getLastColumn() < 12) {
      playersSheet.getRange(1, 12).setValue('MatchShovelsToday');
    }
  }

  var islandSheet = ss.getSheetByName('IslandState');
  if (!islandSheet) {
    islandSheet = ss.insertSheet('IslandState');
  }
  var islandNumVal = islandSheet.getRange('A1').getValue();
  var gridJsonVal = islandSheet.getRange('B1').getValue();
  if (!islandNumVal || !gridJsonVal) {
    var initialGrid = generateIslandGrid_();
    islandSheet.getRange('A1').setValue(1);
    islandSheet.getRange('B1').setValue(JSON.stringify(initialGrid));
    islandSheet.getRange('C1').setValue(5);
    islandSheet.getRange('D1').setValue('[]');
    islandSheet.getRange('E1').setValue(generateRandomShapeSeed_());
  } else {
    if (!islandSheet.getRange('D1').getValue()) {
      islandSheet.getRange('D1').setValue('[]');
    }
    if (!islandSheet.getRange('E1').getValue()) {
      islandSheet.getRange('E1').setValue(generateRandomShapeSeed_());
    }
  }

  var historySheet = ss.getSheetByName('IslandHistory');
  if (!historySheet) {
    historySheet = ss.insertSheet('IslandHistory');
    historySheet.appendRow([
      'IslandNumber',
      'ClearedTimestamp',
      'MVP_Email',
      'MVP_Faction',
      'MVP_Points'
    ]);
    historySheet.setFrozenRows(1);
  }

  var logSheet = ss.getSheetByName('ActionLog');
  if (!logSheet) {
    logSheet = ss.insertSheet('ActionLog');
    logSheet.appendRow([
      'Timestamp',
      'Email',
      'Faction',
      'IslandNumber',
      'ActionType',
      'Coord',
      'Details',
      'DoubloonsEarned'
    ]);
    logSheet.setFrozenRows(1);
  }

  return ss;
}

function generateRandomShapeSeed_() {
  return Math.floor(100000 + Math.random() * 899999999);
}

/**
 * Generates a fresh 20x20 grid (400 tiles):
 * 5 Relics (+500), 65 Locked Chests (~1 in 6), 40 Coin Stashes (+25..+75), 290 Empty Sand (+10).
 */
function generateIslandGrid_() {
  var coords = [];
  for (var r = 0; r < GRID_SIZE; r++) {
    for (var c = 0; c < GRID_SIZE; c++) {
      coords.push({ r: r, c: c });
    }
  }

  for (var i = coords.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = coords[i];
    coords[i] = coords[j];
    coords[j] = tmp;
  }

  var grid = [];
  for (var r2 = 0; r2 < GRID_SIZE; r2++) {
    var row = [];
    for (var c2 = 0; c2 < GRID_SIZE; c2++) {
      row.push({
        r: r2,
        c: c2,
        dug: false,
        dugByEmail: '',
        faction: '',
        type: 'sand',
        value: 10,
        sonarDist: 0
      });
    }
    grid.push(row);
  }

  var idx = 0;

  // 5 Legendary Relics
  for (var k = 0; k < 5; k++) {
    var pos = coords[idx++];
    grid[pos.r][pos.c].type = 'relic';
    grid[pos.r][pos.c].value = 500;
    grid[pos.r][pos.c].relicName = RELIC_NAMES[k];
  }

  // 65 Locked Chests (~1 in 6 tiles)
  for (var ch = 0; ch < CHESTS_PER_ISLAND; ch++) {
    var cPos = coords[idx++];
    grid[cPos.r][cPos.c].type = 'chest';
    grid[cPos.r][cPos.c].value = 0;
  }

  // 40 Loose Coin Stashes (+25 to +75)
  for (var cs = 0; cs < 40; cs++) {
    var sPos = coords[idx++];
    var coinVal = 25 + Math.floor(Math.random() * 11) * 5;
    grid[sPos.r][sPos.c].type = 'coins';
    grid[sPos.r][sPos.c].value = coinVal;
  }

  recomputeSonarDistances_(grid);
  return grid;
}

function recomputeSonarDistances_(grid) {
  var unfoundRelics = [];
  for (var r = 0; r < GRID_SIZE; r++) {
    for (var c = 0; c < GRID_SIZE; c++) {
      if (grid[r][c].type === 'relic' && !grid[r][c].dug) {
        unfoundRelics.push({ r: r, c: c });
      }
    }
  }
  if (unfoundRelics.length === 0) return;

  for (var r2 = 0; r2 < GRID_SIZE; r2++) {
    for (var c2 = 0; c2 < GRID_SIZE; c2++) {
      var tile = grid[r2][c2];
      if (tile.type === 'relic') {
        tile.sonarDist = 0;
        continue;
      }
      var minDist = 999;
      for (var k = 0; k < unfoundRelics.length; k++) {
        var d = Math.abs(r2 - unfoundRelics[k].r) + Math.abs(c2 - unfoundRelics[k].c);
        if (d < minDist) minDist = d;
      }
      tile.sonarDist = minDist;
    }
  }
}

function readPlayers_(playersSheet) {
  var lastRow = playersSheet.getLastRow();
  var players = [];
  var byEmail = {};
  if (lastRow <= 1) {
    return { players: players, byEmail: byEmail };
  }

  var numCols = Math.max(12, playersSheet.getLastColumn());
  var values = playersSheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var email = String(row[0] || '').trim().toLowerCase();
    if (!email) continue;

    var pendingChests = [];
    try {
      pendingChests = row[9] ? JSON.parse(String(row[9])) : [];
    } catch (err) {
      pendingChests = [];
    }

    var p = {
      rowIndex: i + 2,
      email: email,
      pirateName: String(row[1] || email.split('@')[0]),
      faction: String(row[2] || 'coastal'),
      totalDoubloons: Number(row[3] || 0),
      islandDoubloons: Number(row[4] || 0),
      relicsFound: Number(row[5] || 0),
      chestsCracked: Number(row[6] || 0),
      shovelsLeft: Number(row[7] || 0),
      lastShovelDate: formatCellDate_(row[8]),
      pendingChests: pendingChests,
      matchBank: Number(row[10] || 0),
      matchShovelsToday: Number(row[11] || 0)
    };
    players.push(p);
    byEmail[email] = p;
  }

  return { players: players, byEmail: byEmail };
}

function formatCellDate_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function applyDailyShovelResetIfNeeded_(playersSheet, player, todayStr) {
  if (player.lastShovelDate !== todayStr) {
    player.shovelsLeft = DAILY_SHOVELS;
    player.matchShovelsToday = 0;
    player.lastShovelDate = todayStr;
    playersSheet.getRange(player.rowIndex, 8, 1, 2).setValues([[player.shovelsLeft, player.lastShovelDate]]);
    playersSheet.getRange(player.rowIndex, 12).setValue(0);
    return true;
  }
  return false;
}

function readFactionBountyChests_(islandSheet) {
  var raw = islandSheet.getRange('D1').getValue();
  if (!raw) return [];
  try {
    var parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function buildGameStatePayload_(ss, currentEmail) {
  var todayStr = getTodayDateString_();
  var isFrozen = isGameFrozen_();

  var playersSheet = ss.getSheetByName('Players');
  var islandSheet = ss.getSheetByName('IslandState');
  var historySheet = ss.getSheetByName('IslandHistory');
  var logSheet = ss.getSheetByName('ActionLog');

  var playerData = readPlayers_(playersSheet);
  var players = playerData.players;
  var byEmail = playerData.byEmail;
  var me = byEmail[currentEmail] || null;

  var islandNumber = Number(islandSheet.getRange('A1').getValue() || 1);
  var grid = JSON.parse(String(islandSheet.getRange('B1').getValue() || '[]'));
  var relicsRemaining = Number(islandSheet.getRange('C1').getValue() || 0);
  var rawBounties = readFactionBountyChests_(islandSheet);
  var islandShapeSeed = Number(islandSheet.getRange('E1').getValue() || (islandNumber * 7919 + 424242));

  var clientGrid = [];
  for (var r = 0; r < grid.length; r++) {
    var rowOut = [];
    for (var c = 0; c < grid[r].length; c++) {
      var t = grid[r][c];
      if (!t.dug) {
        rowOut.push({ r: t.r, c: t.c, dug: false });
      } else {
        var digger = byEmail[t.dugByEmail];
        rowOut.push({
          r: t.r,
          c: t.c,
          dug: true,
          dugByEmail: t.dugByEmail,
          dugByName: digger ? digger.pirateName : t.dugByEmail,
          faction: t.faction,
          type: t.type,
          value: t.value,
          relicName: t.relicName || '',
          sonarDist: t.sonarDist
        });
      }
    }
    clientGrid.push(rowOut);
  }

  var factionStats = {};
  var factionIds = Object.keys(FACTIONS);
  for (var f = 0; f < factionIds.length; f++) {
    var fid = factionIds[f];
    factionStats[fid] = {
      id: fid,
      name: FACTIONS[fid].name,
      subtitle: FACTIONS[fid].subtitle,
      primary: FACTIONS[fid].primary,
      accent: FACTIONS[fid].accent,
      ideology: FACTIONS[fid].ideology,
      lore: FACTIONS[fid].lore,
      ending: FACTIONS[fid].ending,
      memberCount: 0,
      totalDoubloons: 0,
      avgDoubloons: 0,
      relicsSecured: 0
    };
  }

  for (var p = 0; p < players.length; p++) {
    var pl = players[p];
    var fs = factionStats[pl.faction];
    if (fs) {
      fs.memberCount += 1;
      fs.totalDoubloons += pl.totalDoubloons;
      fs.relicsSecured += pl.relicsFound;
    }
  }

  var factionStandings = [];
  for (var f2 = 0; f2 < factionIds.length; f2++) {
    var st = factionStats[factionIds[f2]];
    st.avgDoubloons = st.memberCount > 0 ? Math.round(st.totalDoubloons / st.memberCount) : 0;
    factionStandings.push(st);
  }
  factionStandings.sort(function(a, b) {
    if (b.totalDoubloons !== a.totalDoubloons) return b.totalDoubloons - a.totalDoubloons;
    return b.relicsSecured - a.relicsSecured;
  });

  var leaderboard = players.map(function(pl) {
    return {
      email: pl.email,
      pirateName: pl.pirateName,
      faction: pl.faction,
      totalDoubloons: pl.totalDoubloons,
      islandDoubloons: pl.islandDoubloons,
      relicsFound: pl.relicsFound,
      chestsCracked: pl.chestsCracked
    };
  }).sort(function(a, b) {
    if (b.totalDoubloons !== a.totalDoubloons) return b.totalDoubloons - a.totalDoubloons;
    return b.relicsFound - a.relicsFound;
  });

  var history = [];
  var histLastRow = historySheet.getLastRow();
  if (histLastRow > 1) {
    var histRows = historySheet.getRange(2, 1, histLastRow - 1, 5).getValues();
    for (var h = histRows.length - 1; h >= 0; h--) {
      var hr = histRows[h];
      var mvpEmail = String(hr[2] || '').trim().toLowerCase();
      var mvpPlayer = byEmail[mvpEmail];
      history.push({
        islandNumber: Number(hr[0]),
        islandName: getIslandName_(Number(hr[0])),
        clearedTimestamp: String(hr[1]),
        mvpEmail: mvpEmail,
        mvpName: mvpPlayer ? mvpPlayer.pirateName : mvpEmail,
        mvpFaction: String(hr[3] || ''),
        mvpPoints: Number(hr[4] || 0)
      });
    }
  }

  var shipLog = [];
  var logLastRow = logSheet.getLastRow();
  if (logLastRow > 1) {
    var startRow = Math.max(2, logLastRow - 34);
    var numRows = logLastRow - startRow + 1;
    var logRows = logSheet.getRange(startRow, 1, numRows, 8).getValues();
    for (var l = logRows.length - 1; l >= 0; l--) {
      var lr = logRows[l];
      var logEmail = String(lr[1] || '').trim().toLowerCase();
      var logPlayer = byEmail[logEmail];
      shipLog.push({
        timestamp: String(lr[0]),
        email: logEmail,
        pirateName: logPlayer ? logPlayer.pirateName : logEmail,
        faction: String(lr[2] || ''),
        islandNumber: Number(lr[3] || 0),
        actionType: String(lr[4] || ''),
        coord: String(lr[5] || ''),
        details: String(lr[6] || ''),
        doubloonsEarned: Number(lr[7] || 0)
      });
    }
  }

  var factionBountyChests = [];

  var sanitizedMe = null;
  if (me) {
    var safeChests = (me.pendingChests || []).map(function(ch) {
      var finder = ch.foundByEmail ? byEmail[ch.foundByEmail] : null;
      return {
        id: ch.id,
        islandNumber: ch.islandNumber,
        coord: ch.coord,
        chestKind: ch.chestKind || 'PERSONAL',
        rewardDoubloons: ch.rewardDoubloons,
        foundByEmail: ch.foundByEmail || '',
        foundByName: ch.foundByEmail ? (finder ? finder.pirateName : ch.foundByEmail) : '',
        attempts: ch.attempts || [],
        maxAttempts: MAX_LOCKPICK_ATTEMPTS,
        status: ch.status || 'OPEN',
        createdAt: ch.createdAt || ''
      };
    });
    sanitizedMe = {
      email: me.email,
      pirateName: me.pirateName,
      faction: me.faction,
      totalDoubloons: me.totalDoubloons,
      islandDoubloons: me.islandDoubloons,
      relicsFound: me.relicsFound,
      chestsCracked: me.chestsCracked,
      shovelsLeft: me.shovelsLeft,
      lastShovelDate: me.lastShovelDate,
      matchBank: me.matchBank || 0,
      matchShovelsToday: me.matchShovelsToday || 0,
      pendingChests: safeChests
    };
  }

  return {
    todayDate: todayStr,
    isFrozen: isFrozen,
    freezeDate: FREEZE_DATE_ISO,
    currentEmail: currentEmail,
    me: sanitizedMe,
    islandNumber: islandNumber,
    islandName: getIslandName_(islandNumber),
    previousIslandName: islandNumber > 1 ? getIslandName_(islandNumber - 1) : null,
    nextIslandName: getIslandName_(islandNumber + 1),
    islandShapeSeed: islandShapeSeed,
    relicsRemaining: relicsRemaining,
    grid: clientGrid,
    factionBountyChests: factionBountyChests,
    factionStandings: factionStandings,
    leaderboard: leaderboard,
    islandHistory: history,
    shipLog: shipLog,
    winningFaction: factionStandings.length > 0 ? factionStandings[0] : null
  };
}

function getGameState() {
  var email = getCurrentUserEmail_();
  var ss = ensureDatabaseInitialized_();
  var playersSheet = ss.getSheetByName('Players');
  var playerData = readPlayers_(playersSheet);
  var me = playerData.byEmail[email];

  if (me && me.lastShovelDate !== getTodayDateString_() && !isGameFrozen_()) {
    var lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      playerData = readPlayers_(playersSheet);
      me = playerData.byEmail[email];
      if (me) {
        applyDailyShovelResetIfNeeded_(playersSheet, me, getTodayDateString_());
      }
      return buildGameStatePayload_(ss, email);
    } finally {
      lock.releaseLock();
    }
  }

  return buildGameStatePayload_(ss, email);
}

function onboardPlayer(pirateName, factionId) {
  var cleanName = String(pirateName || '').trim().slice(0, 48);
  if (!cleanName) {
    throw new Error('Please choose a Pirate Name before setting sail.');
  }
  if (!FACTIONS[factionId]) {
    throw new Error('Invalid faction selected.');
  }
  if (isGameFrozen_()) {
    throw new Error('The treasure hunt concluded on October 1, 2027. Onboarding is closed.');
  }

  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var playerData = readPlayers_(playersSheet);
    if (playerData.byEmail[email]) {
      return buildGameStatePayload_(ss, email);
    }

    var todayStr = getTodayDateString_();
    playersSheet.appendRow([
      email,
      cleanName,
      factionId,
      0,
      0,
      0,
      0,
      DAILY_SHOVELS,
      todayStr,
      '[]',
      0,
      0
    ]);

    var islandNumber = Number(ss.getSheetByName('IslandState').getRange('A1').getValue() || 1);
    var logSheet = ss.getSheetByName('ActionLog');
    logSheet.appendRow([
      new Date().toISOString(),
      email,
      factionId,
      islandNumber,
      'JOIN',
      '—',
      'Pledged allegiance to ' + FACTIONS[factionId].name,
      0
    ]);

    return buildGameStatePayload_(ss, email);
  } finally {
    lock.releaseLock();
  }
}

function renamePirate(newName) {
  var cleanName = String(newName || '').trim().slice(0, 48);
  if (!cleanName) {
    throw new Error('Pirate Name cannot be empty.');
  }
  if (isGameFrozen_()) {
    throw new Error('Standings are frozen for the Finale.');
  }

  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var playerData = readPlayers_(playersSheet);
    var me = playerData.byEmail[email];
    if (!me) {
      throw new Error('Player profile not found.');
    }

    playersSheet.getRange(me.rowIndex, 2).setValue(cleanName);
    return buildGameStatePayload_(ss, email);
  } finally {
    lock.releaseLock();
  }
}

function digTile(r, c) {
  if (isGameFrozen_()) {
    throw new Error('The expedition froze on October 1, 2027. View Final Standings!');
  }

  var row = Number(r);
  var col = Number(c);
  if (isNaN(row) || isNaN(col) || row < 0 || row >= GRID_SIZE || col < 0 || col >= GRID_SIZE) {
    throw new Error('Invalid grid coordinates.');
  }

  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var islandSheet = ss.getSheetByName('IslandState');
    var historySheet = ss.getSheetByName('IslandHistory');
    var logSheet = ss.getSheetByName('ActionLog');

    var playerData = readPlayers_(playersSheet);
    var me = playerData.byEmail[email];
    if (!me) {
      throw new Error('Please complete Pirate Onboarding first.');
    }

    var todayStr = getTodayDateString_();
    applyDailyShovelResetIfNeeded_(playersSheet, me, todayStr);

    if (me.shovelsLeft <= 0) {
      throw new Error('No shovels left! Play Plunder Match or crack Locked Chests for bonus shovels.');
    }

    var islandNumber = Number(islandSheet.getRange('A1').getValue() || 1);
    var grid = JSON.parse(String(islandSheet.getRange('B1').getValue() || '[]'));
    var relicsRemaining = Number(islandSheet.getRange('C1').getValue() || 0);
    var factionBounties = readFactionBountyChests_(islandSheet);

    var tile = grid[row][col];
    if (tile.dug) {
      throw new Error('Tile ' + toCoord_(row, col) + ' was already dug by another operator!');
    }

    me.shovelsLeft -= 1;
    tile.dug = true;
    tile.dugByEmail = email;
    tile.faction = me.faction;

    var coord = toCoord_(row, col);
    var earned = 0;
    var actionType = 'SAND';
    var details = '';
    var toastTitle = '';
    var toastBody = '';
    var islandCleared = false;
    var mvpSummary = null;

    if (tile.type === 'relic') {
      earned = tile.value;
      me.relicsFound += 1;
      relicsRemaining = Math.max(0, relicsRemaining - 1);
      actionType = 'RELIC';
      details = 'Unearthed ' + (tile.relicName || 'Legendary Relic') + '!';
      toastTitle = 'Legendary Relic Unearthed!';
      toastBody = 'You recovered ' + (tile.relicName || 'a Legendary Relic') + ' at ' + coord + ' for +' + earned + ' Doubloons!';
      recomputeSonarDistances_(grid);
    } else if (tile.type === 'chest') {
      actionType = 'CHEST';
      var ts = new Date().getTime();
      var factionMembers = [];
      for (var fm = 0; fm < playerData.players.length; fm++) {
        if (playerData.players[fm].faction === me.faction) {
          factionMembers.push(playerData.players[fm]);
        }
      }
      var factionMemberCount = Math.max(1, factionMembers.length);
      var crewShareReward = Math.max(25, Math.min(125, Math.round(250 / factionMemberCount)));

      me.pendingChests.push({
        id: 'chest_' + islandNumber + '_' + coord + '_' + ts,
        islandNumber: islandNumber,
        coord: coord,
        chestKind: 'PERSONAL',
        secret: randomSecret_(),
        attempts: [],
        maxAttempts: MAX_LOCKPICK_ATTEMPTS,
        status: 'OPEN',
        createdAt: new Date(ts).toISOString()
      });

      var otherCrewNotified = 0;
      for (var cm = 0; cm < factionMembers.length; cm++) {
        var mate = factionMembers[cm];
        mate.pendingChests.push({
          id: 'crew_' + islandNumber + '_' + coord + '_' + ts + '_' + cm,
          islandNumber: islandNumber,
          coord: coord,
          chestKind: 'CREW_SHARE',
          rewardDoubloons: crewShareReward,
          foundByEmail: email,
          secret: randomSecret_(),
          attempts: [],
          maxAttempts: MAX_LOCKPICK_ATTEMPTS,
          status: 'OPEN',
          createdAt: new Date(ts).toISOString()
        });
        if (mate.email !== email) {
          otherCrewNotified++;
          playersSheet.getRange(mate.rowIndex, 10).setValue(JSON.stringify(mate.pendingChests));
        }
      }

      details = otherCrewNotified > 0
        ? ('Dug up 2 chests (Personal + Crew-Share +' + crewShareReward + ') & gifted ' + otherCrewNotified + ' crewmate' + (otherCrewNotified === 1 ? '' : 's') + ' at ' + coord)
        : ('Dug up 2 chests (Personal + Crew-Share +' + crewShareReward + ') at ' + coord);
      toastTitle = 'Locked Chest + Crew-Share (2 Chests)!';
      toastBody = otherCrewNotified > 0
        ? ('Added 2 chests from ' + coord + ' to your Lockpick Chests (Personal +150/+250 & Crew-Share +' + crewShareReward + ') AND sent ' + otherCrewNotified + ' ' + FACTIONS[me.faction].name + ' crewmate' + (otherCrewNotified === 1 ? '' : 's') + ' a Crew-Share Chest (+' + crewShareReward + ')!')
        : ('Added 2 chests from ' + coord + ' to your Lockpick Chests (Personal +150/+250 & Crew-Share +' + crewShareReward + ')!');
    } else if (tile.type === 'coins') {
      earned = tile.value;
      actionType = 'COINS';
      details = 'Found a Loose Coin Stash (+' + earned + ' Doubloons)';
      toastTitle = 'Loose Coin Stash!';
      toastBody = 'Prized +' + earned + ' Doubloons out of ' + coord + '!';
    } else {
      earned = 10;
      actionType = 'SAND';
      details = 'Sonar ping ' + tile.sonarDist + ' (+10 Hutzpah)';
      var msgs = HUTZPAH_MESSAGES[me.faction] || HUTZPAH_MESSAGES.coastal;
      toastTitle = "Captain's Hutzpah (+10 Doubloons)";
      toastBody = msgs[Math.floor(Math.random() * msgs.length)] + ' (Sonar ping: ' + tile.sonarDist + ' to nearest Relic)';
    }

    me.totalDoubloons += earned;
    me.islandDoubloons += earned;

    playersSheet.getRange(me.rowIndex, 4, 1, 7).setValues([[
      me.totalDoubloons,
      me.islandDoubloons,
      me.relicsFound,
      me.chestsCracked,
      me.shovelsLeft,
      me.lastShovelDate,
      JSON.stringify(me.pendingChests)
    ]]);

    logSheet.appendRow([
      new Date().toISOString(),
      email,
      me.faction,
      islandNumber,
      actionType,
      coord,
      details,
      earned
    ]);

    if (relicsRemaining === 0) {
      islandCleared = true;
      var refreshed = readPlayers_(playersSheet);
      var mvp = null;
      for (var i = 0; i < refreshed.players.length; i++) {
        var cand = refreshed.players[i];
        if (!mvp || cand.islandDoubloons > mvp.islandDoubloons ||
            (cand.islandDoubloons === mvp.islandDoubloons && cand.relicsFound > mvp.relicsFound)) {
          mvp = cand;
        }
      }

      if (mvp) {
        historySheet.appendRow([
          islandNumber,
          new Date().toISOString(),
          mvp.email,
          mvp.faction,
          mvp.islandDoubloons
        ]);
        mvpSummary = {
          islandNumber: islandNumber,
          islandName: getIslandName_(islandNumber),
          mvpName: mvp.pirateName,
          mvpFaction: mvp.faction,
          mvpPoints: mvp.islandDoubloons
        };
      }

      var pLast = playersSheet.getLastRow();
      if (pLast > 1) {
        var zeros = [];
        for (var z = 0; z < pLast - 1; z++) {
          zeros.push([0]);
        }
        playersSheet.getRange(2, 5, pLast - 1, 1).setValues(zeros);
      }

      var nextIsland = islandNumber + 1;
      var nextGrid = generateIslandGrid_();
      islandSheet.getRange('A1').setValue(nextIsland);
      islandSheet.getRange('B1').setValue(JSON.stringify(nextGrid));
      islandSheet.getRange('C1').setValue(5);
      islandSheet.getRange('E1').setValue(generateRandomShapeSeed_());

      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'ISLAND_CLEARED',
        coord,
        'Island #' + islandNumber + ' (' + getIslandName_(islandNumber) + ') cleared! Charting Island #' + nextIsland,
        0
      ]);
    } else {
      islandSheet.getRange('B1').setValue(JSON.stringify(grid));
      islandSheet.getRange('C1').setValue(relicsRemaining);
    }

    return {
      gameState: buildGameStatePayload_(ss, email),
      outcome: {
        actionType: actionType,
        coord: coord,
        earned: earned,
        sonarDist: tile.sonarDist,
        toastTitle: toastTitle,
        toastBody: toastBody,
        islandCleared: islandCleared,
        mvpSummary: mvpSummary
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function submitLockpickAttempt(chestId, guessSymbols) {
  if (isGameFrozen_()) {
    throw new Error('The expedition froze on October 1, 2027.');
  }
  if (!Array.isArray(guessSymbols) || guessSymbols.length !== 3) {
    throw new Error('Select 3 symbols to test the lock.');
  }
  for (var i = 0; i < 3; i++) {
    if (LOCKPICK_SYMBOLS.indexOf(guessSymbols[i]) === -1) {
      throw new Error('Invalid lockpick symbol.');
    }
  }

  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var logSheet = ss.getSheetByName('ActionLog');
    var islandNumber = Number(ss.getSheetByName('IslandState').getRange('A1').getValue() || 1);

    var playerData = readPlayers_(playersSheet);
    var me = playerData.byEmail[email];
    if (!me) {
      throw new Error('Player profile not found.');
    }

    var chestIndex = -1;
    for (var c = 0; c < me.pendingChests.length; c++) {
      if (me.pendingChests[c].id === chestId) {
        chestIndex = c;
        break;
      }
    }
    if (chestIndex === -1) {
      throw new Error('Chest not found in your inventory.');
    }

    var chest = me.pendingChests[chestIndex];
    var resEval = evaluateMastermindGuess_(chest.secret, guessSymbols);
    var exact = resEval.exact;
    var partial = resEval.partial;
    var slotFeedback = resEval.slotFeedback;

    chest.attempts.push({
      guess: guessSymbols,
      exact: exact,
      partial: partial,
      slotFeedback: slotFeedback
    });

    var attemptCount = chest.attempts.length;
    var status = 'OPEN';
    var earned = 0;
    var bonusShovel = false;
    var message = exact + ' Exact, ' + partial + ' Partial. (' + (MAX_LOCKPICK_ATTEMPTS - attemptCount) + ' attempts left)';

    if (exact === 3) {
      status = 'CRACKED';
      var isCrewShare = chest.chestKind === 'CREW_SHARE';
      earned = isCrewShare
        ? Number(chest.rewardDoubloons || 85)
        : (attemptCount <= 2 ? 250 : 150);
      bonusShovel = Math.random() < 0.25;
      me.totalDoubloons += earned;
      me.islandDoubloons += earned;
      me.chestsCracked += 1;
      if (bonusShovel) {
        me.shovelsLeft += 1;
      }
      me.pendingChests.splice(chestIndex, 1);

      var chestLabel = isCrewShare ? 'Crew-Share chest' : 'Personal chest';
      message = chestLabel + ' cracked in ' + attemptCount + (attemptCount === 1 ? ' try! +' : ' tries! +') + earned + ' Doubloons' + (bonusShovel ? ' & +1 Bonus Shovel!' : '!');
      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'CHEST_CRACKED',
        chest.coord,
        'Cracked ' + chestLabel.toLowerCase() + ' from ' + chest.coord + ' in ' + attemptCount + ' tries' + (bonusShovel ? ' (+1 Shovel)' : ''),
        earned
      ]);
    } else if (attemptCount >= MAX_LOCKPICK_ATTEMPTS) {
      status = 'FAILED';
      var failLabel = chest.chestKind === 'CREW_SHARE' ? 'Crew-Share chest' : 'Personal chest';
      me.pendingChests.splice(chestIndex, 1);
      message = 'Lock jammed after ' + MAX_LOCKPICK_ATTEMPTS + ' attempts! Combination was ' + chest.secret.join(' · ') + '.';
      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'CHEST_JAMMED',
        chest.coord,
        failLabel + ' from ' + chest.coord + ' jammed after ' + MAX_LOCKPICK_ATTEMPTS + ' attempts',
        0
      ]);
    }

    playersSheet.getRange(me.rowIndex, 4, 1, 7).setValues([[
      me.totalDoubloons,
      me.islandDoubloons,
      me.relicsFound,
      me.chestsCracked,
      me.shovelsLeft,
      me.lastShovelDate,
      JSON.stringify(me.pendingChests)
    ]]);

    return {
      gameState: buildGameStatePayload_(ss, email),
      result: {
        chestId: chestId,
        status: status,
        exact: exact,
        partial: partial,
        slotFeedback: slotFeedback,
        earned: earned,
        bonusShovel: bonusShovel,
        message: message,
        attempts: chest.attempts
      }
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Shared Faction Bounty Chest lockpick attempt stored in IslandState!D1.
 */
function submitFactionChestAttempt(chestId, guessSymbols) {
  if (isGameFrozen_()) {
    throw new Error('The expedition froze on October 1, 2027.');
  }
  if (!Array.isArray(guessSymbols) || guessSymbols.length !== 3) {
    throw new Error('Select 3 symbols to test the lock.');
  }
  for (var i = 0; i < 3; i++) {
    if (LOCKPICK_SYMBOLS.indexOf(guessSymbols[i]) === -1) {
      throw new Error('Invalid lockpick symbol.');
    }
  }

  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var islandSheet = ss.getSheetByName('IslandState');
    var logSheet = ss.getSheetByName('ActionLog');
    var islandNumber = Number(islandSheet.getRange('A1').getValue() || 1);

    var playerData = readPlayers_(playersSheet);
    var me = playerData.byEmail[email];
    if (!me) {
      throw new Error('Player profile not found.');
    }

    var bounties = readFactionBountyChests_(islandSheet);
    var idx = -1;
    for (var b = 0; b < bounties.length; b++) {
      if (bounties[b].id === chestId) {
        idx = b;
        break;
      }
    }
    if (idx === -1) {
      throw new Error('This Faction Bounty Chest was already cracked or jammed by a crewmate!');
    }

    var chest = bounties[idx];
    if (chest.faction !== me.faction) {
      throw new Error('Only members of the owning faction can pick this Bounty Chest.');
    }

    var resEval = evaluateMastermindGuess_(chest.secret, guessSymbols);
    var exact = resEval.exact;
    var partial = resEval.partial;
    var slotFeedback = resEval.slotFeedback;

    chest.attempts.push({
      guess: guessSymbols,
      exact: exact,
      partial: partial,
      slotFeedback: slotFeedback,
      byEmail: email
    });

    var attemptCount = chest.attempts.length;
    var status = 'OPEN';
    var earned = 0;
    var bonusShovel = false;
    var message = exact + ' Exact, ' + partial + ' Partial. (' + (MAX_LOCKPICK_ATTEMPTS - attemptCount) + ' shared attempts left)';

    if (exact === 3) {
      status = 'CRACKED';
      earned = attemptCount <= 2 ? 250 : 150;
      bonusShovel = Math.random() < 0.25;
      me.totalDoubloons += earned;
      me.islandDoubloons += earned;
      me.chestsCracked += 1;
      if (bonusShovel) {
        me.shovelsLeft += 1;
      }
      bounties.splice(idx, 1);

      message = 'Faction Bounty cracked in ' + attemptCount + (attemptCount === 1 ? ' try! +' : ' tries! +') + earned + ' Doubloons' + (bonusShovel ? ' & +1 Bonus Shovel!' : '!');
      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'FACTION_CHEST_CRACKED',
        chest.coord,
        'Cracked ' + FACTIONS[me.faction].name + ' Bounty Chest (' + chest.coord + ') in ' + attemptCount + ' tries',
        earned
      ]);
    } else if (attemptCount >= MAX_LOCKPICK_ATTEMPTS) {
      status = 'FAILED';
      bounties.splice(idx, 1);
      message = 'Faction Bounty jammed after ' + MAX_LOCKPICK_ATTEMPTS + ' attempts! Combination was ' + chest.secret.join(' · ') + '.';
      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'FACTION_CHEST_JAMMED',
        chest.coord,
        FACTIONS[me.faction].name + ' Bounty Chest (' + chest.coord + ') jammed after ' + MAX_LOCKPICK_ATTEMPTS + ' attempts',
        0
      ]);
    }

    islandSheet.getRange('D1').setValue(JSON.stringify(bounties));
    playersSheet.getRange(me.rowIndex, 4, 1, 7).setValues([[
      me.totalDoubloons,
      me.islandDoubloons,
      me.relicsFound,
      me.chestsCracked,
      me.shovelsLeft,
      me.lastShovelDate,
      JSON.stringify(me.pendingChests)
    ]]);

    return {
      gameState: buildGameStatePayload_(ss, email),
      result: {
        chestId: chestId,
        status: status,
        exact: exact,
        partial: partial,
        slotFeedback: slotFeedback,
        earned: earned,
        bonusShovel: bonusShovel,
        message: message,
        attempts: chest.attempts
      }
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Banks Plunder Match (60-sec 7x7 Match-3) score in MatchBank and converts every 2,000 pts into +1 Shovel (max 3/day).
 */
function submitPlunderMatchScore(points) {
  if (isGameFrozen_()) {
    throw new Error('The expedition froze on October 1, 2027.');
  }

  var rawPoints = Math.max(0, Math.min(25000, Math.floor(Number(points || 0))));
  var email = getCurrentUserEmail_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = ensureDatabaseInitialized_();
    var playersSheet = ss.getSheetByName('Players');
    var logSheet = ss.getSheetByName('ActionLog');
    var islandNumber = Number(ss.getSheetByName('IslandState').getRange('A1').getValue() || 1);

    var playerData = readPlayers_(playersSheet);
    var me = playerData.byEmail[email];
    if (!me) {
      throw new Error('Complete Pirate Onboarding first.');
    }

    var todayStr = getTodayDateString_();
    applyDailyShovelResetIfNeeded_(playersSheet, me, todayStr);

    me.matchBank = (me.matchBank || 0) + rawPoints;
    var remainingQuota = Math.max(0, MAX_MATCH_SHOVELS_PER_DAY - (me.matchShovelsToday || 0));
    var convertible = Math.floor(me.matchBank / MATCH_POINTS_PER_SHOVEL);
    var bonusEarned = Math.min(convertible, remainingQuota);

    me.matchBank -= bonusEarned * MATCH_POINTS_PER_SHOVEL;
    me.matchShovelsToday = (me.matchShovelsToday || 0) + bonusEarned;
    me.shovelsLeft += bonusEarned;

    playersSheet.getRange(me.rowIndex, 8, 1, 5).setValues([[
      me.shovelsLeft,
      me.lastShovelDate,
      JSON.stringify(me.pendingChests),
      me.matchBank,
      me.matchShovelsToday
    ]]);

    if (rawPoints > 0 || bonusEarned > 0) {
      logSheet.appendRow([
        new Date().toISOString(),
        email,
        me.faction,
        islandNumber,
        'PLUNDER_MATCH',
        '7×7',
        'Scored ' + rawPoints + ' pts in Plunder Match (+' + bonusEarned + ' Shovel' + (bonusEarned === 1 ? '' : 's') + ', ' + me.matchBank + ' pts banked)',
        0
      ]);
    }

    var message = 'Banked ' + rawPoints + ' pts! ';
    if (bonusEarned > 0) {
      message += 'Earned +' + bonusEarned + ' Bonus Shovel' + (bonusEarned === 1 ? '' : 's') + '! (' + me.matchBank + ' pts saved in bank)';
    } else if (me.matchShovelsToday >= MAX_MATCH_SHOVELS_PER_DAY) {
      message += 'Daily 3-shovel Plunder Match cap reached; ' + me.matchBank + ' pts saved in MatchBank for tomorrow.';
    } else {
      message += (MATCH_POINTS_PER_SHOVEL - me.matchBank) + ' more pts needed for your next Bonus Shovel.';
    }

    return {
      gameState: buildGameStatePayload_(ss, email),
      summary: {
        pointsScored: rawPoints,
        bonusEarned: bonusEarned,
        newBank: me.matchBank,
        matchShovelsToday: me.matchShovelsToday,
        shovelsLeft: me.shovelsLeft,
        message: message
      }
    };
  } finally {
    lock.releaseLock();
  }
}
