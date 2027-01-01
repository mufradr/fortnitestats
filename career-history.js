const careerHistory = (() => {
  let database;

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

  function makeTable(headers, rows) {
    const wrap = node("div", undefined, "career-history-scroll");
    const table = node("table", undefined, "career-history-table");
    const header = table.createTHead().insertRow();
    for (const label of headers) {
      const cell = node("th", label);
      cell.scope = "col";
      header.appendChild(cell);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const line = body.insertRow();
      for (const value of row) line.insertCell().textContent = value;
    }
    wrap.appendChild(table);
    return wrap;
  }

  function disclosure(label, render, open = false) {
    const details = node("details", undefined, "career-history-detail");
    details.appendChild(node("summary", label));
    if (open) {
      details.open = true;
      details.appendChild(render());
    } else {
      details.addEventListener("toggle", () => {
        if (details.open && details.childElementCount === 1) details.appendChild(render());
      });
    }
    return details;
  }

  function addPodiumBadge(summary, rank, event = "") {
    const medal = ["", "gold", "silver", "bronze"][rank];
    if (!medal) return;
    const prefix = event ? `${event} ` : "";
    summary.prepend(node("span", `${prefix}${medal[0].toUpperCase()}${medal.slice(1)}`, `career-medal career-medal-${medal}`), " ");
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
      totals.textContent = `Your lineups earned ${score.cumulativePoints} points across the selected tournaments.`;
      selectAll.disabled = selected.size === events.length;
      clear.disabled = selected.size === 0;
      if (!counted.length) {
        output.replaceChildren(node("p", "Select a tournament to show its points."));
        return;
      }
      output.replaceChildren(makeTable(
        ["Rank", "Exact trio", "Total pts", "Opens pts", "Finals pts", "Finals played", "Titles"],
        teamLeaderboard(counted).map((team, rank) => [
          rank + 1, `${team.squad}${team.isUser ? " (your lineup)" : ""}`, team.totalPoints, team.opensPoints,
          team.finalsPoints, team.finals, team.titles
        ])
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
        team.pts, team.wins, team.elims, team.spawnWins, team.drop || "—"])));
    container.appendChild(disclosure("Lineups and ratings", () => makeTable(["Place", "Player", "Era", "Region", "Role", "OVR", "IGL / Mech / Clutch"],
      round.standings.flatMap(team => team.roster.map(player => [
        team.rank, player.name, player.era, player.region, player.role, player.overall,
        `${player.stats?.igling} / ${player.stats?.mechanics} / ${player.stats?.clutch}`
      ])))));
    return container;
  }

  function renderRun(container, run) {
    container.replaceChildren();
    const rounds = run.rounds || [];
    if (rounds.length) {
      const score = summarize(run);
      if (run.historyStartIndex > 0) {
        container.appendChild(node("p", `Recorded standings begin at event ${run.historyStartIndex + 1}.`));
      }
      container.appendChild(node("p", `${score.cumulativePoints} total player points · ${score.finalsPoints} Finals points · ${score.globalsPlacement
        ? `Globals #${score.globalsPlacement} with ${score.globalsPoints} points` : "No player Globals appearance recorded"} · ${score.finalsWins} finals won`));
      container.appendChild(disclosure("Season team leaderboard", () => cumulativeLeaderboard(rounds),
        Boolean(run.completedRun || run.seasonCompleted || run.outcome)));
      container.appendChild(node("h3", "Tournament history"));
      for (const round of rounds) {
        const user = round.standings.find(team => team.isUser);
        const line = user ? `#${user.rank} · ${user.pts} pts` : "AI only";
        const section = disclosure(`${round.event} · ${round.phase} · ${line}`, () => roundContents(round));
        if (user) addPodiumBadge(section.firstChild, user.rank);
        container.appendChild(section);
      }
    } else {
      container.appendChild(node("p", "Tournament standings are available for rounds played with history enabled."));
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

  async function renderHall(container, legacySummaries) {
    const content = node("div", undefined, "career-history-hall");
    container.replaceChildren(node("p", "Loading completed runs…"), content);
    const loading = container.firstChild;
    let saved = [];
    try {
      saved = await readHallSummaries();
    } catch {
      content.appendChild(node("p", "The browser could not open the full-run archive."));
    }
    loading.remove();
    const recent = [...saved].sort((a, b) => b.endedAt - a.endedAt).concat(legacySummaries);
    const globals = saved.filter(run => Number.isInteger(run.globalsPlacement)).sort((a, b) =>
      b.globalsPoints - a.globalsPoints || a.globalsPlacement - b.globalsPlacement || b.endedAt - a.endedAt
    ).slice(0, 10);
    const globalsIds = new Set(globals.map(run => run.id));
    const season = saved.filter(run => run.hasStandings && Number.isFinite(run.cumulativePoints) && !globalsIds.has(run.id)).sort((a, b) =>
      b.cumulativePoints - a.cumulativePoints || b.finalsPoints - a.finalsPoints ||
      b.finalsWins - a.finalsWins || b.endedAt - a.endedAt
    ).slice(0, 20);

    function list(runs, ranking = null) {
      const list = node("div", undefined, "career-history-list");
      if (!runs.length) list.appendChild(node("p", "No runs in this list yet."));
      runs.forEach((run, rank) => {
        const date = run.endedAt ? new Date(run.endedAt).toLocaleDateString() : run.date;
        const score = ranking === "globals"
          ? `Globals #${run.globalsPlacement} · ${run.globalsPoints} Globals points`
          : run.hasStandings && Number.isFinite(run.cumulativePoints) ? `${run.cumulativePoints} total points` : "Summary only";
        const line = [ranking ? `#${rank + 1}` : "", score, run.outcome, date].filter(Boolean).join(" · ");
        const entry = disclosure(line, () => {
          const pane = node("div");
          if (run.trio) pane.appendChild(node("p", run.trio));
          if (run.id) {
            read("seasons", run.id).then(record => {
              if (record) renderRun(pane, record);
              else pane.appendChild(node("p", "The full run could not be found."));
            }).catch(() => pane.appendChild(node("p", "The full run could not be loaded.")));
          } else if (run.perks?.length) {
            pane.appendChild(node("p", `Perks: ${run.perks.join(", ")}`));
          }
          return pane;
        });
        addPodiumBadge(entry.firstChild, run.globalsPlacement ?? (run.isChampion ? 1 : null), "Globals");
        list.appendChild(entry);
      });
      return list;
    }

    content.append(
      node("h3", "Top 30 Hall of Fame"),
      node("h4", "Top 10 by Globals points"),
      node("p", "Ten spots reserved for points scored at Globals. Ties use Globals placement, then most recent."),
      list(globals, "globals"),
      node("h4", "Top 20 by cumulative run points"),
      node("p", "Includes points earned by all of your lineups in Opens, Finals, and Globals. Ties use Finals points, finals won, then most recent."),
      list(season, "season"),
      node("h3", "Recent five"), list(recent.slice(0, 5))
    );
    if (recent.length > 5) content.appendChild(disclosure("All saved runs", () => list(recent)));
  }

  return { capture, archive, renderRun, renderHall };
})();
