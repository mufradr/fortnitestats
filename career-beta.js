const careerBetaView = document.getElementById("careerBeta");

const renderCareerBeta = (() => {
  const saveKey = "fncs_circuit_career_beta_v1";
  const regions = ["EU", "NAC", "NAW", "BR", "ASIA", "ME", "OCE"];
  const seasons = {
    2024: { era: ERAS[3], size: 2, majors: 3 },
    2025: { era: ERAS[4], size: 3, majors: 3 },
    2026: { era: ERAS[5], size: 2, majors: 2 }
  };
  const builds = {
    IGL: { igling: 77, mechanics: 64, clutch: 67 },
    Fragger: { igling: 64, mechanics: 77, clutch: 67 },
    Support: { igling: 70, mechanics: 66, clutch: 72 }
  };
  const training = {
    mechanics: { name: "Mechanics drills", note: "+2 Mechanics · −14 energy", cost: 0, energy: -14, boost: 2 },
    igling: { name: "Rotation review", note: "+2 Game sense · −10 energy", cost: 0, energy: -10, boost: 2 },
    clutch: { name: "Coached endgames", note: "+3 Clutch · −12 energy · $150", cost: 150, energy: -12, boost: 3 },
    rest: { name: "Rest day", note: "+24 energy · restores negative form", cost: 0, energy: 24 }
  };
  const clubs = [
    { name: "Independent", division: 5, pay: 0, camp: 0 },
    { name: "Northline Academy", division: 4, pay: 180, camp: 1 },
    { name: "Crosswind Esports", division: 3, pay: 330, camp: 1 },
    { name: "Signal Pro Team", division: 2, pay: 500, camp: 2 }
  ];
  const regionalDrops = [
    "North Ridge", "Harbor Warehouses", "Canal Market", "West Orchards", "South Junction",
    "Stonebridge", "River Depot", "Hilltop Estate", "East Quarry", "Pine Cabins",
    "Coastal Docks", "Central Station", "Wind Farm", "Lakeside", "South Lookout", "Dry Creek"
  ].map((name, index) => ({
    id: `circuit-drop-${index}`, name, tier: index < 4 ? "A" : index < 11 ? "B" : "C",
    perfMod: index < 4 ? 0.8 : index < 11 ? 0.35 : -0.15, elimBonus: 0
  }));
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const dollars = amount => `$${amount.toLocaleString("en-US")}`;
  const signed = amount => amount > 0 ? `+${amount}` : String(amount);

  let storageWarning = false;
  let career = null;
  try {
    const saved = JSON.parse(localStorage.getItem(saveKey));
    if (saved?.version === 1 && Object.hasOwn(seasons, saved.year) && Array.isArray(saved.history)) career = saved;
  } catch {
    storageWarning = true;
  }

  function save() {
    try {
      if (career) localStorage.setItem(saveKey, JSON.stringify(career));
      else localStorage.removeItem(saveKey);
      storageWarning = false;
    } catch {
      storageWarning = true;
    }
  }

  function seasonEvents(year) {
    const events = [];
    for (let major = 1; major <= seasons[year].majors; major++) {
      events.push({ name: `Divisional Cup ${major}`, type: "cup", games: 6 });
      events.push({ name: `FNCS Major ${major}`, type: "major", games: 12 });
    }
    events.push({ name: "Global Championship", type: "globals", games: 12 });
    return events;
  }

  function eraPool() {
    const era = seasons[career.year].era;
    return PLAYERS.flatMap(player => player.seasons[era]
      ? [{ id: player.id, name: player.name, era, ...player.seasons[era] }]
      : []);
  }

  function dropPool() {
    const chapter = seasons[career.year].era.split(" (")[0];
    return [...POIS.filter(poi => poi.chapter === chapter), ...regionalDrops];
  }

  function shuffle(values) {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
      const swap = Math.floor(Math.random() * (index + 1));
      [result[index], result[swap]] = [result[swap], result[index]];
    }
    return result;
  }

  function resetWeek() {
    career.form = Math.trunc(career.form * 0.65);
    career.energy = Math.min(100, career.energy + 12);
    career.days = 2 + clubs[career.club].camp;
  }

  function startSeason() {
    const cards = shuffle(eraPool()).sort((left, right) =>
      Number(right.region === career.region) - Number(left.region === career.region));
    const slots = seasons[career.year].size - 1;
    const retained = career.partners.filter(id => cards.some(card => card.id === id)).slice(0, slots);
    career.offers = [...new Set([...retained, ...cards.slice(0, 10).map(card => card.id)])];
    career.partners = [...new Set([...retained, ...career.offers])].slice(0, slots);
    career.eventIndex = 0;
    career.finalsRoster = null;
    career.qualified = false;
    career.globalsRoster = null;
    career.seasonOver = false;
    resetWeek();
  }

  function makeRivals(event, partners) {
    const size = seasons[career.year].size;
    const cards = eraPool();
    if (career.finalsRoster) {
      const byId = new Map(cards.map(card => [card.id, card]));
      return career.finalsRoster.map(roster => roster.map(id => byId.get(id)));
    }
    const local = shuffle(cards.filter(card => !partners.some(partner => partner.id === card.id)));
    if (event.type !== "globals") {
      local.sort((left, right) => Number(right.region === career.region) - Number(left.region === career.region));
    }
    const rivals = [];
    const limit = Math.floor(100 / size) - 1;
    for (let index = 0; index + size <= local.length && rivals.length < limit; index += size) {
      rivals.push(local.slice(index, index + size));
    }
    return rivals;
  }

  function simulateEvent(event, teammates, drop) {
    const isOpen = event.type === "major" && !career.finalsRoster;
    const games = isOpen ? 6 : event.games;
    const drops = shuffle(dropPool());
    const spotlight = event.type === "globals" ? 8 : event.type === "major" && !isOpen ? 5 : 0;
    const target = 67 + (5 - career.division) * 2.5 + spotlight;

    const rivals = makeRivals(event, teammates).map((roster, index) => {
      const base = calculateTeamStats(roster);
      const difficulty = value => target + (value - 79) * 0.53;
      return {
        id: `beta-rival-${index}`, roster, squad: roster.map(card => card.name).join(" / "),
        stats: { igl: difficulty(base.igl), mech: difficulty(base.mech), clutch: difficulty(base.clutch) },
        poi: drops[index % drops.length], pts: 0, wins: 0, elims: 0
      };
    });

    const own = career.stats;
    const energyMod = (career.energy - 65) / 8 + career.form * 0.6;
    const teamFit = new Set([career.role, ...teammates.map(card => card.role)]).size - 1;
    const blend = key => own[key] * 0.65 +
      teammates.reduce((total, card) => total + card.stats[key], 0) / teammates.length * 0.35 + energyMod + teamFit;
    const player = {
      id: "beta-player", isUser: true, squad: career.name, poi: drop,
      stats: { igl: blend("igling"), mech: blend("mechanics"), clutch: blend("clutch") },
      pts: 0, wins: 0, elims: 0
    };
    const lobby = [player, ...rivals];
    const matches = [];
    for (let game = 1; game <= games; game++) {
      const field = shuffle(lobby);
      const entries = playCareerFinalsMatch(field, 1);
      applyCareerMatchResults(entries);
      const { res, spawn } = entries.find(entry => entry.team.isUser);
      matches.push({ place: res.placement, points: res.points, elims: res.elims,
        drop: spawn.contested ? (spawn.wonSpawn ? "Won contest" : "Lost contest") : "Clear landing" });
    }
    const standings = rankLobby(lobby);
    const cut = Math.max(1, Math.min(Math.floor(100 / seasons[career.year].size), Math.ceil(lobby.length * 0.65)));
    if (isOpen && player.finalRank <= cut) {
      career.finalsRoster = standings.slice(0, cut).filter(team => !team.isUser)
        .map(team => team.roster.map(card => card.id));
    }
    const qualified = !isOpen && event.type === "major" && player.finalRank <= Math.max(2, Math.ceil(lobby.length * 0.22));
    if (qualified && !career.qualified) {
      career.qualified = true;
      career.globalsRoster = teammates.map(card => card.id);
    }
    return {
      title: isOpen ? `${event.name} Opens` : event.type === "major" ? `${event.name} Finals` : event.name,
      isOpen, advanced: isOpen && Boolean(career.finalsRoster), cut, qualified, matches,
      rank: player.finalRank, field: lobby.length, points: player.pts, wins: player.wins,
      leaders: standings.slice(0, 5).map(team => ({ name: team.squad, points: team.pts }))
    };
  }

  function processResult(event, result) {
    const percentile = (result.rank - 1) / Math.max(1, result.field - 1);
    career.form = clamp(career.form + (percentile <= 0.25 ? 3 : percentile >= 0.7 ? -3 : 0), -10, 10);
    career.energy = clamp(career.energy - (result.matches.length + 5), 0, 100);
    const award = result.isOpen ? 0 : result.rank === 1 ? 1200 : percentile <= 0.25 ? 480 : percentile <= 0.5 ? 150 : 0;
    const salary = result.advanced ? 0 : clubs[career.club].pay;
    career.cash += award + salary;
    const previousDivision = career.division;
    if (event.type === "cup") {
      career.ladder += percentile <= 0.15 ? 38 : percentile <= 0.4 ? 22 : percentile >= 0.72 ? -24 : 0;
      if (career.ladder >= 60 && career.division > 1) {
        career.division--;
        career.ladder -= 60;
      } else if (career.ladder < 0 && career.division < 5) {
        career.division++;
        career.ladder += 60;
      }
      career.ladder = clamp(career.ladder, 0, 60);
    }
    result.year = career.year;
    result.cash = award + salary;
    result.divisionChange = previousDivision - career.division;
    career.report = result;
    career.history.push({ year: career.year, title: result.title, rank: result.rank, field: result.field, points: result.points });
    save();
    render(true);
  }

  function continueCareer() {
    if (!career.report) return;
    const event = seasonEvents(career.year)[career.eventIndex];
    const advance = !career.report.advanced;
    career.report = null;
    if (advance) {
      career.finalsRoster = null;
      career.eventIndex++;
      career.seasonOver = event.type === "globals";
      if (!career.seasonOver) resetWeek();
    }
    save();
    render(true);
  }

  const options = (pairs, selected) => pairs.map(([value, label]) =>
    `<option value="${value}"${String(value) === String(selected) ? " selected" : ""}>${label}</option>`).join("");

  function setup() {
    return `<div class="cb-header"><h2>Career Beta</h2>
      <p>Build a player, climb five divisions and earn a place at Globals.</p></div>
      <form id="cb-setup" class="cb-panel">
        <h3>Choose your starting season</h3>
        <div class="cb-fields">
          <label>Player tag<input name="name" required maxlength="24" placeholder="Your tag"></label>
          <label>Season<select name="year">${options(Object.keys(seasons).map(year => [year, year]), 2024)}</select></label>
          <label>Region<select name="region">${options(regions.map(region => [region, region]), "EU")}</select></label>
          <label>Role<select name="role">${options(Object.keys(builds).map(role => [role, role]), "Fragger")}</select></label>
        </div>
        <p>The condensed calendar uses duos in 2024 and 2026 and trios in 2025. Results are simulated.</p>
        <button class="cb-primary" type="submit">Start career</button>
      </form>`;
  }

  function eventPanel(event) {
    if (career.seasonOver) {
      return `<div class="cb-panel"><h3>${career.year} season complete</h3>
        <p>${career.year < 2026 ? "Carry your player, ranking and earnings into the next season." : "Your career results are saved in the record below."}</p>
        ${career.year < 2026 ? '<button class="cb-primary" data-action="next-season">Start next season</button>' : ""}</div>`;
    }
    const isFinals = Boolean(career.finalsRoster);
    const missing = event.type === "globals" && !career.qualified;
    const offers = eraPool().filter(card => career.offers.includes(card.id));
    const slots = seasons[career.year].size - 1;
    const lineup = event.type === "globals" ? career.globalsRoster || career.partners : career.partners;
    return `<form id="cb-event" class="cb-panel">
      <h3>${event.name}${event.type !== "major" ? "" : isFinals ? " Finals" : " Opens"}</h3>
      <p>${missing ? "Earn a Globals place by finishing near the top of a Major final."
        : `${event.type === "major" && !isFinals ? 6 : event.games} games · ${isFinals || event.type === "globals" ? "Qualified lineup locked · Choose your drop" : "Choose your lineup and drop"}`}</p>
      ${missing ? '<button class="cb-primary" type="submit">Close out season</button>' : `
        <div class="cb-fields">
          ${Array.from({ length: slots }, (_, index) => `<label>Teammate ${index + 1}
            <select name="mate${index}"${isFinals || event.type === "globals" ? " disabled" : ""}>${options(offers.map(card =>
              [card.id, `${card.name} · ${card.region} · ${card.overall} OVR`]), lineup[index])}</select></label>`).join("")}
          <label>Drop spot<select name="drop">${options(dropPool().map(poi => [poi.id, `${poi.name} · ${poi.tier} tier`]))}</select></label>
        </div>
        <button class="cb-primary" type="submit">Simulate round</button>`}
      <p id="cb-event-error" role="alert"></p>
    </form>`;
  }

  function resultPanel() {
    const result = career.report;
    return `<div class="cb-panel"><h3>${result.title} · #${result.rank} of ${result.field}</h3>
      <p>${result.points} points · ${result.wins} wins · ${dollars(result.cash)} earned</p>
      <p>${result.advanced ? `Made the top ${result.cut}. Your lineup advances to Finals.`
        : result.isOpen ? `Missed the top ${result.cut} cut.`
        : result.qualified ? "You earned a Globals place with this lineup."
        : result.divisionChange ? (result.divisionChange > 0 ? "Promoted to" : "Relegated to") + ` Division ${career.division}.` : ""}</p>
      <details class="cb-details"><summary>Game results and top five</summary>
        <div class="cb-scroll"><table><thead><tr><th>Game</th><th>Place</th><th>Elims</th><th>Points</th><th>Drop</th></tr></thead>
          <tbody>${result.matches.map((match, index) => `<tr><td>${index + 1}</td><td>${match.place}</td><td>${match.elims}</td><td>${match.points}</td><td>${match.drop}</td></tr>`).join("")}</tbody></table></div>
        <ol id="cb-leaders"></ol>
      </details>
      <button class="cb-primary" data-action="continue">${result.advanced ? "Prepare for Finals" : "Continue"}</button></div>`;
  }

  function dashboard() {
    const events = seasonEvents(career.year);
    const event = events[career.eventIndex];
    const stats = [
      ["Division", `${career.division} · ${career.ladder}/60 pts`], ["Bank", dollars(career.cash)],
      ["Energy", `${career.energy}%`], ["Form", signed(career.form)], ["Globals", career.qualified ? "Qualified" : "In contention"]
    ];
    return `<div class="cb-header"><div><h2 id="cb-name"></h2><p>Career Beta · ${career.year} · ${career.region} · ${career.role}</p></div>
      <button class="cb-secondary" data-action="reset">New career</button></div>
      <dl class="cb-metrics">${stats.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join("")}</dl>
      <div class="cb-layout"><div class="cb-main">
        ${career.report ? resultPanel() : eventPanel(event)}
        ${!career.report && !career.seasonOver ? `<section class="cb-panel"><h3>Practice block</h3>
          <p>${career.days} day${career.days === 1 ? "" : "s"} available · Game sense ${career.stats.igling} · Mechanics ${career.stats.mechanics} · Clutch ${career.stats.clutch}</p>
          <div class="cb-training">${Object.entries(training).map(([id, drill]) =>
            `<button class="cb-secondary" data-action="train" data-drill="${id}"${!career.days || career.cash < drill.cost ? " disabled" : ""}>
              <strong>${drill.name}</strong><small>${drill.note}</small></button>`).join("")}</div></section>` : ""}
      </div><aside class="cb-main">
        <section class="cb-panel"><h3>Season calendar</h3>
          <ol class="cb-calendar">${events.map((item, index) => `<li${index === career.eventIndex ? ' aria-current="step"' : ""}>
            <span>${item.name}</span><small>${index < career.eventIndex ? "Complete" : index === career.eventIndex ? "Current" : "Upcoming"}</small></li>`).join("")}</ol>
        </section>
        <section class="cb-panel"><h3>Club offers</h3>
          <p>${clubs[career.club].name} · ${dollars(clubs[career.club].pay)} per completed event</p>
          ${clubs.map((club, index) => index === career.club ? "" : `<button class="cb-secondary cb-contract"
            data-action="sign" data-club="${index}"${career.division > club.division || career.report || career.finalsRoster ? " disabled" : ""}>
            ${club.name} · D${club.division} · ${dollars(club.pay)}/event</button>`).join("")}
        </section>
      </aside></div>
      ${career.history.length ? `<details class="cb-panel"><summary>Career record · ${career.history.length} rounds</summary>
        <ul class="cb-record">${career.history.slice().reverse().map(row =>
          `<li>${row.year} · ${row.title} · ${row.rank ? `#${row.rank}/${row.field} · ${row.points} pts` : "Missed qualification"}</li>`).join("")}</ul></details>` : ""}`;
  }

  function render(focus = false) {
    careerBetaView.innerHTML = `<div class="cb-shell">${career ? dashboard() : setup()}
      ${storageWarning ? '<p role="status">Browser storage is unavailable for this session.</p>' : ""}</div>`;
    if (career) careerBetaView.querySelector("#cb-name").textContent = career.name;
    const leaders = careerBetaView.querySelector("#cb-leaders");
    if (leaders) {
      for (const team of career.report.leaders) {
        const row = document.createElement("li");
        row.textContent = `${team.name} · ${team.points} pts`;
        leaders.appendChild(row);
      }
    }
    if (focus) {
      const heading = careerBetaView.querySelector("h3");
      heading.tabIndex = -1;
      heading.focus();
    }
  }

  careerBetaView.addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(event.target);
    if (event.target.id === "cb-setup") {
      const name = data.get("name").trim();
      const role = data.get("role");
      const year = Number(data.get("year"));
      const region = data.get("region");
      if (!name || !Object.hasOwn(builds, role) || !Object.hasOwn(seasons, year) || !regions.includes(region)) return;
      career = {
        version: 1, name, role, year, region, stats: { ...builds[role] }, division: 5, ladder: 25,
        partners: [], cash: 400, club: 0, form: 0, energy: 85, history: [], report: null
      };
      startSeason();
      save();
      render(true);
      return;
    }
    if (!career || career.report || career.seasonOver) return;
    const current = seasonEvents(career.year)[career.eventIndex];
    if (current.type === "globals" && !career.qualified) {
      career.history.push({ year: career.year, title: current.name });
      career.seasonOver = true;
      save();
      render(true);
      return;
    }
    const locked = career.finalsRoster || current.type === "globals";
    const ids = locked ? (current.type === "globals" ? career.globalsRoster || career.partners : career.partners) : Array.from({ length: seasons[career.year].size - 1 },
      (_, index) => data.get(`mate${index}`));
    const cards = eraPool();
    const teammates = ids.map(id => cards.find(card => card.id === id));
    if (new Set(ids).size !== ids.length || teammates.some(card => !card || !career.offers.includes(card.id))) {
      careerBetaView.querySelector("#cb-event-error").textContent = "Choose a different player for each teammate slot.";
      return;
    }
    const drop = dropPool().find(poi => poi.id === data.get("drop"));
    if (!drop) return;
    career.partners = ids;
    processResult(current, simulateEvent(current, teammates, drop));
  });

  careerBetaView.addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button || button.disabled || !career) return;
    const { action } = button.dataset;
    if (action === "continue") {
      continueCareer();
      return;
    }
    if (action === "train") {
      const drill = training[button.dataset.drill];
      if (!career.days || career.cash < drill.cost) return;
      career.days--;
      career.cash -= drill.cost;
      career.energy = clamp(career.energy + drill.energy, 0, 100);
      if (drill.boost) {
        const skill = button.dataset.drill;
        career.stats[skill] = Math.min(99, career.stats[skill] + drill.boost);
      } else if (career.form < 0) {
        career.form = Math.min(0, career.form + 2);
      }
    } else if (action === "sign") {
      const club = Number(button.dataset.club);
      if (career.division > clubs[club].division) return;
      career.club = club;
    } else if (action === "next-season" && career.seasonOver && career.year < 2026) {
      career.year++;
      startSeason();
    } else if (action === "reset") {
      if (!confirm("Replace your Career Beta save?")) return;
      career = null;
    }
    save();
    render(action === "next-season" || action === "reset");
  });

  return render;
})();
