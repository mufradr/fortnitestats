const careerHistory = (() => {
  let database;
  const number = new Intl.NumberFormat();
  const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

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
    let cumulativePoints = 0;
    let finalsPoints = 0;
    let globalsPoints = 0;
    let globalsPlacement = null;
    let finalsWins = 0;
    for (const round of record.rounds || []) {
      const player = round.standings.find(team => team.isUser);
      if (!player) continue;
      cumulativePoints += player.pts;
      if (round.phase === "Opens") continue;
      finalsPoints += player.pts;
      if (round.phase === "Globals") {
        globalsPoints = player.pts;
        globalsPlacement = player.rank;
      }
      if (player.rank === 1) finalsWins++;
    }
    return { cumulativePoints, finalsPoints, globalsPoints, globalsPlacement, finalsWins };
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
          if (Object.hasOwn(summary, "cumulativePoints") && Object.hasOwn(summary, "globalsPlacement")) continue;
          const season = seasons.get(summary.id);
          season.onsuccess = () => {
            if (season.result) {
              Object.assign(summary, summarize(season.result));
            } else {
              summary.cumulativePoints = null;
              summary.globalsPlacement = null;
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
        spawnWins: team.spawnWins || 0
      }))
    };
    if (index < 0) state.rounds.push(round);
    else state.rounds[index] = round;
  }

  function teamLeaderboard(rounds) {
    const teams = new Map();
    for (const round of rounds) {
      for (const team of round.standings) {
        const key = team.roster?.length ? team.roster.map(player => player.id).sort().join("|") : team.squad;
        let total = teams.get(key);
        if (!total) {
          total = { squad: team.roster?.map(player => player.name).join(" · ") || team.squad,
            finalsPoints: 0, opensPoints: 0, finals: 0, titles: 0, isUser: false };
          teams.set(key, total);
        }
        total.isUser ||= team.isUser;
        if (round.phase === "Opens") total.opensPoints += team.pts;
        else {
          total.finalsPoints += team.pts;
          total.finals++;
          if (team.rank === 1) total.titles++;
        }
      }
    }
    return [...teams.values()].map(team => ({
      ...team, totalPoints: team.opensPoints + team.finalsPoints
    })).sort((a, b) => b.totalPoints - a.totalPoints ||
      b.finalsPoints - a.finalsPoints || b.titles - a.titles || a.squad.localeCompare(b.squad));
  }

  function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label !== undefined) element.textContent = label;
    if (className) element.className = className;
    return element;
  }

  function makeTable(headers, rows, highlightedRows) {
    const wrap = node("div", undefined, "career-history-scroll");
    const table = node("table", undefined, "career-history-table");
    const header = table.createTHead().insertRow();
    for (const label of headers) {
      const cell = node("th", label);
      cell.scope = "col";
      header.appendChild(cell);
    }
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

  function cumulativeLeaderboard(rounds) {
    const container = node("div");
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
    const totals = node("p");
    totals.setAttribute("aria-live", "polite");
    const output = node("div");

    function update() {
      const selected = new Set(checkboxes.filter(box => box.checked).map(box => box.value));
      const counted = rounds.filter(round => selected.has(round.event));
      const score = summarize({ rounds: counted });
      totals.textContent = `Your lineups earned ${number.format(score.cumulativePoints)} points across the selected tournaments.`;
      selectAll.disabled = selected.size === events.length;
      clear.disabled = selected.size === 0;
      if (!counted.length) {
        output.replaceChildren(node("p", "Select a tournament to show its points."));
        return;
      }
      const teams = teamLeaderboard(counted);
      output.replaceChildren(makeTable(
        ["Rank", "Exact trio", "Total pts", "Opens pts", "Finals pts", "Finals played", "Titles"],
        teams.map((team, rank) => [
          rank + 1, `${team.squad}${team.isUser ? " (your lineup)" : ""}`, team.totalPoints, team.opensPoints,
          team.finalsPoints, team.finals, team.titles
        ]),
        teams.map(team => team.isUser)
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
    container.append(picker, totals, output);
    update();
    return container;
  }

  function roundContents(round) {
    const container = node("div");
    container.appendChild(makeTable(["Place", "Trio", "Points", "Wins", "Elims", "Spawn wins", "Last drop"],
      round.standings.map(team => [team.rank, `${team.squad || "Trio"}${team.isUser ? " (you)" : ""}`,
        team.pts, team.wins, team.elims, team.spawnWins, team.drop || "—"]), round.standings.map(team => team.isUser)));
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
      container.appendChild(scoreOverview(summarize(run)));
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
    const score = ranking === "globals"
      ? `${number.format(run.globalsPoints)} Globals pts`
      : Number.isFinite(run.cumulativePoints) && run.hasStandings ? `${number.format(run.cumulativePoints)} total pts` : "Summary only";
    header.append(title, node("span", score, "career-history-result"));
    const meta = node("span", undefined, "career-history-run-meta");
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
    const season = saved.filter(run => run.hasStandings && Number.isFinite(run.cumulativePoints) && !globalsIds.has(run.id)).sort((a, b) =>
      b.cumulativePoints - a.cumulativePoints || b.finalsPoints - a.finalsPoints ||
      b.finalsWins - a.finalsWins || b.endedAt - a.endedAt
    ).slice(0, 20);

    const content = node("div", undefined, "career-history-hall");
    content.append(
      archiveSection("Top 10 by Globals points", "Ties use Globals placement, then the most recent run.", runList(globals, "globals")),
      archiveSection("Top 20 by cumulative run points", "Points from all your lineups in Opens, Finals, and Globals. Ties use Finals points, titles, then the most recent run.", runList(season, "season")),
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
