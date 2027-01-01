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
    let finalsPoints = 0;
    let globalsPoints = 0;
    let globalsPlacement = null;
    let finalsWins = 0;
    for (const round of record.rounds || []) {
      if (round.phase === "Opens") continue;
      const player = round.standings.find(team => team.isUser);
      if (!player) continue;
      finalsPoints += player.pts;
      if (round.phase === "Globals") {
        globalsPoints = player.pts;
        globalsPlacement = player.rank;
      }
      if (player.rank === 1) finalsWins++;
    }
    return { finalsPoints, globalsPoints, globalsPlacement, finalsWins };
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
          if (Object.hasOwn(summary, "globalsPlacement")) continue;
          const season = seasons.get(summary.id);
          season.onsuccess = () => {
            summary.globalsPlacement = season.result ? summarize(season.result).globalsPlacement : null;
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
    return [...teams.values()].sort((a, b) => b.finalsPoints - a.finalsPoints ||
      b.titles - a.titles || b.opensPoints - a.opensPoints || a.squad.localeCompare(b.squad));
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
      container.appendChild(node("p", `${score.finalsPoints} player Finals points · ${score.globalsPlacement
        ? `Globals #${score.globalsPlacement} with ${score.globalsPoints} points` : "No player Globals appearance recorded"} · ${score.finalsWins} finals won`));
      container.appendChild(disclosure("Season team leaderboard", () => makeTable(
        ["Rank", "Exact trio", "Finals pts", "Finals played", "Titles", "Opens pts"],
        teamLeaderboard(rounds).map((team, rank) => [rank + 1, `${team.squad}${team.isUser ? " (your lineup)" : ""}`,
          team.finalsPoints, team.finals, team.titles, team.opensPoints])
      ), Boolean(run.completedRun || run.seasonCompleted || run.outcome)));
      container.appendChild(node("h3", "Tournament history"));
      for (const round of rounds) {
        const user = round.standings.find(team => team.isUser);
        const line = user ? `#${user.rank} · ${user.pts} pts` : "AI only";
        container.appendChild(disclosure(`${round.event} · ${round.phase} · ${line}`, () => roundContents(round)));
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
      a.globalsPlacement - b.globalsPlacement || b.globalsPoints - a.globalsPoints || b.endedAt - a.endedAt
    ).slice(0, 10);
    const globalsIds = new Set(globals.map(run => run.id));
    const season = saved.filter(run => run.hasStandings && !globalsIds.has(run.id)).sort((a, b) =>
      b.finalsPoints - a.finalsPoints || b.globalsPoints - a.globalsPoints ||
      b.finalsWins - a.finalsWins || b.endedAt - a.endedAt
    ).slice(0, 20);

    function list(runs, ranking = null) {
      const list = node("div", undefined, "career-history-list");
      if (!runs.length) list.appendChild(node("p", "No runs in this list yet."));
      runs.forEach((run, rank) => {
        const date = run.endedAt ? new Date(run.endedAt).toLocaleDateString() : run.date;
        const score = ranking === "globals"
          ? `Globals #${run.globalsPlacement} · ${run.globalsPoints} Globals points`
          : run.hasStandings ? `${run.finalsPoints} Finals points` : "Summary only";
        const line = [ranking ? `#${rank + 1}` : "", score, run.outcome, date].filter(Boolean).join(" · ");
        list.appendChild(disclosure(line, () => {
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
        }));
      });
      return list;
    }

    content.append(
      node("h3", "Top 30 Hall of Fame"),
      node("h4", "Best Globals finishes · 10 reserved spots"),
      node("p", "Ranked by placement at Globals. Ties use Globals points, then most recent."),
      list(globals, "globals"),
      node("h4", "Best season scores · 20 spots"),
      node("p", "Ranked by total Finals points across the season. Ties use Globals points, finals won, then most recent."),
      list(season, "season"),
      node("h3", "Recent five"), list(recent.slice(0, 5))
    );
    if (recent.length > 5) content.appendChild(disclosure("All saved runs", () => list(recent)));
  }

  return { capture, archive, renderRun, renderHall };
})();
