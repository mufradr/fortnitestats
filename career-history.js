const careerHistory = (() => {
  let database;
  const number = new Intl.NumberFormat();
  const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const rankingModes = [
    { label: "Both", points: "cumulativePoints", column: "Total pts", badge: "total pts" },
    { label: "Finals", points: "finalsPoints", column: "Finals pts", badge: "Finals pts", played: "finalsPlayed" },
    { label: "Opens", points: "opensPoints", column: "Opens pts", badge: "Opens pts", played: "opensPlayed" }
  ];
  const [combinedRanking, finalsRanking] = rankingModes;

  function openDatabase() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open("fncs_legacy_seasons", 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("seasons", { keyPath: "id" });
          request.result.createObjectStore("summaries", { keyPath: "id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          database = null;
          reject(request.error);
        };
      });
    }
    return database;
  }

  async function read(store, id) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const items = db.transaction(store).objectStore(store);
      const request = id ? items.get(id) : items.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function summarize(record) {
    let opensPoints = 0;
    let finalsPoints = 0;
    let opensPlayed = 0;
    let finalsPlayed = 0;
    let globalsPoints = 0;
    let globalsPlacement = null;
    let finalsWins = 0;
    for (const round of record.rounds || []) {
      const player = round.standings.find(team => team.isUser);
      if (!player) continue;
      if (round.phase === "Opens") {
        opensPoints += player.pts;
        opensPlayed++;
        continue;
      }
      finalsPoints += player.pts;
      finalsPlayed++;
      if (round.phase === "Globals") {
        globalsPoints = player.pts;
        globalsPlacement = player.rank;
      }
      if (player.rank === 1) finalsWins++;
    }
    return {
      cumulativePoints: opensPoints + finalsPoints, opensPoints, finalsPoints, opensPlayed, finalsPlayed,
      globalsPoints, globalsPlacement, finalsWins
    };
  }

  async function readHallSummaries() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["summaries", "seasons"], "readwrite");
      const summaries = transaction.objectStore("summaries");
      const seasons = transaction.objectStore("seasons");
      const request = summaries.getAll();
      request.onsuccess = () => {
        for (const summary of request.result) {
          if (Object.hasOwn(summary, "opensPlayed") && Object.hasOwn(summary, "cumulativePoints") &&
              Object.hasOwn(summary, "globalsPlacement")) continue;
          const season = seasons.get(summary.id);
          season.onsuccess = () => {
            if (season.result) {
              Object.assign(summary, summarize(season.result));
            } else {
              // Keep any existing summary scores if the full round history is unavailable.
              summary.cumulativePoints ??= null;
              summary.globalsPlacement ??= null;
              summary.opensPlayed = 0;
              summary.finalsPlayed = 0;
            }
            summaries.put(summary);
          };
        }
      };
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function archive(record) {
    const { completedRun, rounds, history, roster, perks, qualifiedTrios, globalsFinish, historyStartIndex } = record;
    if (!completedRun) return;
    const summary = {
      ...completedRun, ...summarize(record),
      trio: roster.map(player => `${player.name} (${player.overall})`).join(" · "),
      perks: perks.map(perk => perk.name), hasStandings: Boolean(rounds?.length), historyStartIndex
    };
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["seasons", "summaries"], "readwrite");
      transaction.objectStore("seasons").put({ ...summary, rounds, history, roster, perks, qualifiedTrios, globalsFinish });
      transaction.objectStore("summaries").put(summary);
      transaction.oncomplete = () => resolve(summary);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function clear() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["seasons", "summaries"], "readwrite");
      transaction.objectStore("seasons").clear();
      transaction.objectStore("summaries").clear();
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function capture(state, event, phase, standings) {
    if (!state.rounds?.length) {
      state.rounds = [];
      state.historyStartIndex = state.eventIndex;
    }
    const index = state.rounds.findIndex(round => round.event === event.name && round.phase === phase);
    const round = {
      event: event.name, phase,
      games: phase === "Opens" ? event.openGames ?? 6 : event.games,
      standings: standings.map((team, rank) => ({
        rank: rank + 1, isUser: Boolean(team.isUser),
        squad: team.roster?.map(player => player.name).join(" · ") || team.cleanSquad || team.squad ||
          (team.isUser ? "Your trio" : `Trio ${rank + 1}`),
        roster: (team.roster || []).map(player => ({ ...player, stats: { ...player.stats } })),
        drop: team.poi?.name, pts: team.pts, wins: team.wins, elims: team.elims || 0,
        spawnWins: team.spawnWins || 0, spawnContests: team.spawnContests ?? null
      }))
    };
    if (index < 0) state.rounds.push(round);
    else state.rounds[index] = round;
  }

  function offSpawnTotals() {
    return Object.fromEntries(rankingModes.map(mode => [mode.points, { wins: 0, contests: 0, rounds: 0 }]));
  }

  function addOffSpawnResult(totals, phase, team) {
    // Earlier saves recorded wins, but not how many games the team was contested.
    if (!Number.isInteger(team.spawnContests)) return;
    const phaseKey = phase === "Opens" ? "opensPoints" : "finalsPoints";
    for (const record of [totals.cumulativePoints, totals[phaseKey]]) {
      record.wins += team.spawnWins ?? 0;
      record.contests += team.spawnContests;
      record.rounds++;
    }
  }

  function offSpawnRatio(record) {
    return `${number.format(record.wins)}/${number.format(record.contests)}`;
  }

  function playerOffSpawn(rounds) {
    const totals = offSpawnTotals();
    let olderRounds = 0;
    for (const round of rounds) {
      const team = round.standings.find(row => row.isUser);
      if (!team) continue;
      if (!Number.isInteger(team.spawnContests)) olderRounds++;
      addOffSpawnResult(totals, round.phase, team);
    }
    return { totals, olderRounds };
  }

  function teamTotals(rounds) {
    const teams = new Map();
    for (const round of rounds) {
      for (const team of round.standings) {
        const key = team.roster?.length ? team.roster.map(player => player.id).sort().join("|") : team.squad;
        let total = teams.get(key);
        if (!total) {
          total = { squad: team.roster?.map(player => player.name).join(" · ") || team.squad,
            finalsPoints: 0, opensPoints: 0, opensPlayed: 0, finalsPlayed: 0, finalsWins: 0, isUser: false,
            offSpawn: offSpawnTotals() };
          teams.set(key, total);
        }
        total.isUser ||= team.isUser;
        addOffSpawnResult(total.offSpawn, round.phase, team);
        if (round.phase === "Opens") {
          total.opensPoints += team.pts;
          total.opensPlayed++;
        } else {
          total.finalsPoints += team.pts;
          total.finalsPlayed++;
          if (team.rank === 1) total.finalsWins++;
        }
      }
    }
    return [...teams.values()].map(team => ({
      ...team, cumulativePoints: team.opensPoints + team.finalsPoints
    }));
  }

  function hasScore(row, ranking) {
    return Number.isFinite(row[ranking.points]) && (!ranking.played || row[ranking.played] > 0);
  }

  function compareScores(a, b, ranking) {
    return b[ranking.points] - a[ranking.points] ||
      (ranking === combinedRanking ? b.finalsPoints - a.finalsPoints : 0) ||
      (ranking.points === "opensPoints" ? 0 : b.finalsWins - a.finalsWins);
  }

  function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label !== undefined) element.textContent = label;
    if (className) element.className = className;
    return element;
  }

  function makeTable(headers, rows, highlightedRows, rankedColumn) {
    const wrap = node("div", undefined, "career-history-scroll");
    const table = node("table", undefined, "career-history-table");
    const header = table.createTHead().insertRow();
    headers.forEach((label, index) => {
      const cell = node("th", label);
      cell.scope = "col";
      if (index === rankedColumn) cell.setAttribute("aria-sort", "descending");
      header.appendChild(cell);
    });
    const body = table.createTBody();
    rows.forEach((row, index) => {
      const line = body.insertRow();
      if (highlightedRows?.[index]) line.className = "career-history-your-row";
      for (const value of row) line.insertCell().textContent = value;
    });
    wrap.appendChild(table);
    return wrap;
  }

  function disclosure(label, render) {
    const details = node("details", undefined, "career-history-detail");
    const summary = node("summary");
    summary.append(label);
    details.appendChild(summary);
    details.addEventListener("toggle", () => {
      if (details.open && details.childElementCount === 1) details.appendChild(render());
    });
    return details;
  }

  function addPodiumBadge(summary, rank, event = "") {
    const medal = ["", "gold", "silver", "bronze"][rank];
    if (!medal) return;
    const prefix = event ? `${event} ` : "";
    summary.appendChild(node("span", `${prefix}${medal[0].toUpperCase()}${medal.slice(1)}`, `career-medal career-medal-${medal}`));
  }

  function rankingPicker(onChange, initialMode = combinedRanking, label = "Rank by points") {
    const picker = node("fieldset", undefined, "career-ranking-picker");
    const choices = node("div", undefined, "career-ranking-options");
    for (const mode of rankingModes) {
      const button = node("button", mode.label);
      button.type = "button";
      button.setAttribute("aria-pressed", mode === initialMode);
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-pressed") === "true") return;
        for (const option of choices.children) option.setAttribute("aria-pressed", option === button);
        onChange(mode);
      });
      choices.appendChild(button);
    }
    picker.append(node("legend", label), choices,
      node("p", "Both adds Opens and Finals. Finals include Globals.", "career-history-note"));
    return picker;
  }

  function cumulativeLeaderboard(rounds) {
    const container = node("div");
    let ranking = combinedRanking;
    const rankBy = rankingPicker(mode => {
      ranking = mode;
      update();
    });
    const events = [...new Set(rounds.map(round => round.event))];
    const picker = node("fieldset", undefined, "career-tournament-picker");
    picker.appendChild(node("legend", "Tournaments counted in the point total"));
    const controls = node("div", undefined, "career-tournament-controls");
    const selectAll = node("button", "Select all", "btn-secondary");
    const clear = node("button", "Clear", "btn-secondary");
    selectAll.type = clear.type = "button";
    controls.append(selectAll, clear);
    picker.appendChild(controls);
    const choices = node("div", undefined, "career-tournament-options");
    const checkboxes = events.map(event => {
      const label = node("label");
      const checkbox = node("input");
      checkbox.type = "checkbox";
      checkbox.value = event;
      checkbox.checked = true;
      label.append(checkbox, document.createTextNode(event));
      choices.appendChild(label);
      return checkbox;
    });
    picker.appendChild(choices);
    const totals = node("p", undefined, "career-ranking-total");
    totals.setAttribute("aria-live", "polite");
    const offSpawn = node("p", undefined, "career-history-note");
    const output = node("div");

    function update() {
      const selected = new Set(checkboxes.filter(box => box.checked).map(box => box.value));
      const counted = rounds.filter(round => selected.has(round.event));
      const score = summarize({ rounds: counted });
      const pointLabel = ranking === combinedRanking ? "points" : `${ranking.label} points`;
      totals.textContent = `Your lineups earned ${number.format(score[ranking.points])} ${pointLabel} across the selected tournaments.`;
      const record = playerOffSpawn(counted).totals[ranking.points];
      const phaseLabel = ranking === combinedRanking ? "Opens + Finals" : ranking.label;
      offSpawn.textContent = record.rounds
        ? `${phaseLabel} off-spawn: ${offSpawnRatio(record)} wins in contested games. Only rounds with contest counts are included.`
        : `${phaseLabel} off-spawn: no contest records for your lineups in this selection.`;
      selectAll.disabled = selected.size === events.length;
      clear.disabled = selected.size === 0;
      if (!counted.length) {
        output.replaceChildren(node("p", "Select a tournament to show its points."));
        return;
      }
      const teams = teamTotals(counted).filter(team => hasScore(team, ranking)).sort((a, b) =>
        compareScores(a, b, ranking) || a.squad.localeCompare(b.squad));
      if (!teams.length) {
        output.replaceChildren(node("p", `No ${ranking.label} rounds in the selected tournaments.`));
        return;
      }
      const pointColumns = [ranking, ...rankingModes.filter(mode => mode !== ranking)];
      output.replaceChildren(makeTable(
        ["Rank", "Exact trio", ranking.column, "Off-spawn W / C", ...pointColumns.slice(1).map(mode => mode.column), "Finals played", "Titles"],
        teams.map((team, rank) => {
          const teamRecord = team.offSpawn[ranking.points];
          return [rank + 1, `${team.squad}${team.isUser ? " (your lineup)" : ""}`, number.format(team[ranking.points]),
            teamRecord.rounds ? offSpawnRatio(teamRecord) : "—",
            ...pointColumns.slice(1).map(mode => number.format(team[mode.points])), team.finalsPlayed, team.finalsWins];
        }),
        teams.map(team => team.isUser), 2
      ));
    }

    selectAll.addEventListener("click", () => {
      checkboxes.forEach(box => { box.checked = true; });
      update();
    });
    clear.addEventListener("click", () => {
      checkboxes.forEach(box => { box.checked = false; });
      update();
    });
    picker.addEventListener("change", update);
    container.append(rankBy, picker, totals, offSpawn, output);
    update();
    return container;
  }

  function roundContents(round) {
    const container = node("div");
    container.appendChild(makeTable(["Place", "Trio", "Points", "Wins", "Elims", "Off-spawn W / C", "Last drop"],
      round.standings.map(team => [team.rank, `${team.squad || "Trio"}${team.isUser ? " (you)" : ""}`,
        team.pts, team.wins, team.elims,
        Number.isInteger(team.spawnContests) ? offSpawnRatio({ wins: team.spawnWins, contests: team.spawnContests })
          : Number.isInteger(team.spawnWins) ? `${team.spawnWins} wins · contests unknown` : "—",
        team.drop || "—"]), round.standings.map(team => team.isUser)));
    container.appendChild(disclosure("Lineups and ratings", () => makeTable(["Place", "Player", "Era", "Region", "Role", "OVR", "IGL / Mech / Clutch"],
      round.standings.flatMap(team => (team.roster || []).map(player => [
        team.rank, player.name, player.era, player.region, player.role, player.overall,
        `${player.stats?.igling} / ${player.stats?.mechanics} / ${player.stats?.clutch}`
      ])))));
    return container;
  }

  function emptyState(title, message) {
    const state = node("div", undefined, "career-history-empty");
    state.append(node("strong", title), node("p", message));
    return state;
  }

  function scoreOverview(score) {
    const metrics = node("dl", undefined, "career-history-overview");
    const entries = [
      ["Total points", number.format(score.cumulativePoints)],
      ["Finals points", number.format(score.finalsPoints)],
      ["Finals won", number.format(score.finalsWins)],
      ["Globals", score.globalsPlacement ? `#${score.globalsPlacement} · ${number.format(score.globalsPoints)} pts` : "—"]
    ];
    for (const [label, value] of entries) {
      const tile = node("div");
      tile.append(node("dt", label), node("dd", value));
      metrics.appendChild(tile);
    }
    return metrics;
  }

  function offSpawnOverview(rounds) {
    const { totals, olderRounds } = playerOffSpawn(rounds);
    const section = node("section", undefined, "career-offspawn");
    const note = "Wins / contested games across your lineups. Finals include Globals.";
    section.append(node("h3", "Your off-spawn record"),
      node("p", olderRounds ? `${note} Earlier rounds without contest counts are excluded.` : note, "career-history-note"));
    const metrics = node("dl", undefined, "career-history-overview career-offspawn-overview");
    for (const [label, points] of [["Opens", "opensPoints"], ["Finals", "finalsPoints"], ["Both", "cumulativePoints"]]) {
      const record = totals[points];
      const tile = node("div");
      const detail = record.contests ? `${Math.round(record.wins / record.contests * 100)}% win rate`
        : record.rounds ? "No contests" : "No records";
      tile.append(node("dt", label), node("dd", record.rounds ? offSpawnRatio(record) : "—"),
        node("dd", detail, "career-offspawn-detail"));
      metrics.appendChild(tile);
    }
    section.appendChild(metrics);
    return section;
  }

  function tournamentHistory(rounds) {
    const timeline = node("section", undefined, "career-history-timeline");
    timeline.appendChild(node("h3", "Tournament history"));
    const events = new Map();
    for (const round of rounds) {
      if (!events.has(round.event)) {
        const event = node("div", undefined, "career-history-event");
        event.appendChild(node("h4", round.event));
        timeline.appendChild(event);
        events.set(round.event, event);
      }
      const user = round.standings.find(team => team.isUser);
      const summary = node("span", undefined, "career-history-summary");
      const result = node("span", user ? `#${user.rank} · ${number.format(user.pts)} pts` : "AI only", "career-history-result");
      if (user) addPodiumBadge(result, user.rank);
      summary.append(node("span", round.games ? `${round.phase} · ${round.games} games` : round.phase), result);
      events.get(round.event).appendChild(disclosure(summary, () => roundContents(round)));
    }
    return timeline;
  }

  function renderRun(container, run) {
    container.replaceChildren();
    const rounds = run.rounds || [];
    if (rounds.length) {
      container.append(scoreOverview(summarize(run)), offSpawnOverview(rounds));
      if (run.historyStartIndex > 0) {
        container.appendChild(node("p", `Recorded standings begin at event ${run.historyStartIndex + 1}.`, "career-history-note"));
      }
      container.append(
        disclosure("Season team leaderboard", () => cumulativeLeaderboard(rounds)),
        tournamentHistory(rounds)
      );
    } else {
      container.appendChild(run.outcome || run.seasonCompleted
        ? emptyState("No round standings saved", "This season has a saved summary. Roster and activity details appear below when available.")
        : emptyState("No tournament results yet", "Play a round in Legacy Career to see its standings here."));
    }
    if (run.roster?.length) {
      container.appendChild(disclosure("Saved roster and perks", () => node("p", [
        run.roster.map(player => `${player.name} · ${player.era} · ${player.overall} OVR`).join(" / "),
        `Perks: ${run.perks?.map(perk => perk.name).join(", ") || "None"}`
      ].join(" · "))));
    }
    if (run.qualifiedTrios?.length) {
      container.appendChild(disclosure("Globals tickets", () => makeTable(["Trio", "Event", "Finish"],
        run.qualifiedTrios.map(ticket => [ticket.squad, ticket.event, ticket.rank]))));
    }
    if (run.history?.length) {
      container.appendChild(disclosure("Run activity", () => {
        const list = node("ul", undefined, "career-history-log");
        for (const entry of run.history) list.appendChild(node("li", entry.msg));
        return list;
      }));
    }
  }

  function runDate(run) {
    return run.endedAt ? shortDate.format(run.endedAt) : run.date || "";
  }

  function runCard(run, ranking, rank) {
    const summary = node("span", undefined, "career-history-run-card");
    const header = node("span", undefined, "career-history-summary");
    const title = node("span", undefined, "career-history-run-title");
    if (ranking) title.appendChild(node("span", `#${rank + 1}`, "career-history-rank"));
    title.appendChild(node("strong", run.outcome || "Completed season"));
    const mode = ranking && ranking !== "globals" ? ranking : combinedRanking;
    const score = ranking === "globals"
      ? `${number.format(run.globalsPoints)} Globals pts`
      : run.hasStandings && Number.isFinite(run[mode.points]) ? `${number.format(run[mode.points])} ${mode.badge}` : "Summary only";
    header.append(title, node("span", score, "career-history-result"));
    const meta = node("span", undefined, "career-history-run-meta");
    if (ranking && ranking !== "globals" && mode !== finalsRanking) {
      meta.appendChild(node("span", `${number.format(run.finalsPoints)} Finals pts`));
    }
    addPodiumBadge(meta, run.globalsPlacement ?? (run.isChampion ? 1 : null), "Globals");
    if (run.globalsPlacement) meta.appendChild(node("span", `Globals #${run.globalsPlacement}`));
    if (runDate(run)) meta.appendChild(node("span", runDate(run)));
    if (run.trio) meta.appendChild(node("span", run.trio));
    summary.append(header, meta);
    return disclosure(summary, () => {
      const pane = node("div", undefined, "career-history-run-body");
      if (!run.id) {
        if (run.perks?.length) pane.appendChild(node("p", `Perks: ${run.perks.join(", ")}`));
        else pane.appendChild(node("p", "Round standings were unavailable for this save."));
        return pane;
      }
      pane.appendChild(node("p", "Loading tournament results…"));
      read("seasons", run.id).then(record => {
        if (record) renderRun(pane, record);
        else pane.replaceChildren(node("p", "The full run could not be found."));
      }).catch(() => pane.replaceChildren(node("p", "The full run could not be loaded.")));
      return pane;
    });
  }

  function runList(runs, ranking) {
    const list = node("div", undefined, "career-history-list");
    if (!runs.length) list.appendChild(node("p", "No qualifying runs yet.", "career-history-note"));
    runs.forEach((run, rank) => list.appendChild(runCard(run, ranking, rank)));
    return list;
  }

  function archiveSection(title, caption, body) {
    const section = node("section", undefined, "career-history-section");
    section.appendChild(node("h3", title));
    if (caption) section.appendChild(node("p", caption, "career-history-note"));
    section.appendChild(body);
    return section;
  }

  function savedRuns(recent) {
    const section = node("section", undefined, "career-history-saved");
    const toolbar = node("div", undefined, "career-history-toolbar");
    const filter = node("label", "Search saved runs");
    const search = node("input");
    search.type = "search";
    search.placeholder = "Trio or result";
    filter.appendChild(search);
    const count = node("p", undefined, "career-history-note");
    count.setAttribute("role", "status");
    toolbar.append(filter, count);
    const list = node("div");
    const more = node("button", "Show more runs", "btn-secondary");
    more.type = "button";
    let matches;
    let shown;

    function showMore() {
      const batch = matches.slice(shown, shown + 12);
      batch.forEach(run => list.appendChild(runCard(run)));
      shown += batch.length;
      more.hidden = shown >= matches.length;
      return batch.length;
    }

    function update() {
      const query = search.value.trim().toLocaleLowerCase();
      matches = recent.filter(run => [run.trio, run.outcome, runDate(run)].join(" ").toLocaleLowerCase().includes(query));
      count.textContent = query ? `${number.format(matches.length)} of ${number.format(recent.length)} runs` : `${number.format(recent.length)} saved ${recent.length === 1 ? "run" : "runs"} · Newest first`;
      list.replaceChildren();
      shown = 0;
      showMore();
      if (!matches.length) list.appendChild(emptyState("No matching runs", "Try another player name or result."));
    }

    list.className = "career-history-list";
    search.addEventListener("input", update);
    more.addEventListener("click", () => {
      const next = shown;
      if (showMore()) list.children[next].querySelector("summary").focus();
    });
    section.append(toolbar, list, more);
    update();
    return section;
  }

  function hallRankings(saved, recent) {
    const globals = saved.filter(run => Number.isInteger(run.globalsPlacement)).sort((a, b) =>
      b.globalsPoints - a.globalsPoints || a.globalsPlacement - b.globalsPlacement || b.endedAt - a.endedAt
    ).slice(0, 10);
    const globalsIds = new Set(globals.map(run => run.id));
    const qualified = saved.filter(run => run.hasStandings && !globalsIds.has(run.id) && hasScore(run, finalsRanking))
      .sort((a, b) => compareScores(a, b, finalsRanking) || b.endedAt - a.endedAt)
      .slice(0, 20);
    const season = node("div");
    const count = node("p", undefined, "career-history-note career-ranking-total");
    count.setAttribute("role", "status");

    function rankSeason(mode) {
      const ranked = [...qualified].sort((a, b) => compareScores(a, b, mode));
      const sortLabel = mode === combinedRanking ? "combined" : mode.label;
      count.textContent = `${qualified.length} of 20 spots filled. Sorted by ${sortLabel} points.`;
      season.replaceChildren(runList(ranked, mode));
    }

    const seasonBody = node("div");
    seasonBody.append(rankingPicker(rankSeason, finalsRanking, "Sort qualifying runs by points"), count, season);
    rankSeason(finalsRanking);

    const content = node("div", undefined, "career-history-hall");
    content.append(
      archiveSection("Top 10 by Globals points", "Ties use Globals placement, then the most recent run.", runList(globals, "globals")),
      archiveSection("Top 20 season runs", "Finals points across all your lineups determine which runs qualify. Ties use Finals titles, then the most recent run.", seasonBody),
      archiveSection("Recent five", "", runList(recent.slice(0, 5)))
    );
    return content;
  }

  async function renderArchive(container, legacySummaries, view) {
    const panel = node("div");
    const loading = node("p", "Loading completed runs…", "career-history-note");
    loading.setAttribute("role", "status");
    panel.appendChild(loading);
    container.replaceChildren(panel);
    let saved = [];
    try {
      saved = await readHallSummaries();
    } catch {
      panel.appendChild(node("p", "The browser could not open the full-run archive."));
    }
    loading.remove();
    const recent = saved.sort((a, b) => b.endedAt - a.endedAt).concat(legacySummaries);
    if (recent.length) panel.appendChild(view === "hall" ? hallRankings(saved, recent) : savedRuns(recent));
    else if (!panel.childElementCount) panel.appendChild(emptyState("No saved runs yet", "Finish a Legacy Career season to save its full results here."));
  }

  return { capture, archive, clear, renderRun, renderArchive };
})();
