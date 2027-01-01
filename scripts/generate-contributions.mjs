#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'vishalgangwar85';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const TIMEZONE = 'Asia/Kolkata';

if (!TOKEN) {
  console.error('Error: GITHUB_TOKEN environment variable is required.');
  process.exit(1);
}

const OUT_DIR = path.resolve(process.cwd(), 'profile');

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getISTDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function formatISTDateTime(date = new Date()) {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatted} IST`;
}

function formatDisplayDate(isoDate, includeYear = true) {
  if (!isoDate) return 'N/A';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  }).format(dt);
}

function formatShortDate(isoDate) {
  return formatDisplayDate(isoDate, false);
}

function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatDateRange(startISO, endISO) {
  if (!startISO || !endISO) return 'No active streak';
  if (startISO === endISO) return formatDisplayDate(startISO, true);
  const sameYear = startISO.slice(0, 4) === endISO.slice(0, 4);
  if (sameYear) {
    return `${formatShortDate(startISO)} – ${formatDisplayDate(endISO, true)}`;
  }
  return `${formatDisplayDate(startISO, true)} – ${formatDisplayDate(endISO, true)}`;
}

function formatNumber(n) {
  return new Intl.NumberFormat('en-US').format(n);
}

async function graphql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'vishalgangwar85-contributions-generator',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${bodyText}`);
  }

  const json = await res.json();
  if (json.errors && json.errors.length > 0) {
    throw new Error(`GitHub GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

const USER_OVERVIEW_QUERY = `
query($login: String!) {
  user(login: $login) {
    login
    name
    createdAt
    followers {
      totalCount
    }
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, orderBy: {field: PUSHED_AT, direction: DESC}) {
      totalCount
      nodes {
        name
        isPrivate
        stargazerCount
        forkCount
        languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection {
      contributionYears
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
    }
  }
}
`;

const YEAR_CONTRIBUTIONS_QUERY = `
query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      totalRepositoryContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
    }
  }
}
`;

async function fetchGitHubData() {
  const overviewData = await graphql(USER_OVERVIEW_QUERY, { login: USERNAME });
  const user = overviewData.user;
  if (!user) {
    throw new Error(`GitHub user "${USERNAME}" not found.`);
  }

  const years = [...new Set(user.contributionsCollection.contributionYears)].sort((a, b) => a - b);
  const yearlyCollections = [];

  for (const year of years) {
    const from = `${year}-01-01T00:00:00Z`;
    const to = `${year}-12-31T23:59:59Z`;
    const yearData = await graphql(YEAR_CONTRIBUTIONS_QUERY, {
      login: USERNAME,
      from,
      to,
    });
    yearlyCollections.push({
      year,
      collection: yearData.user.contributionsCollection,
    });
  }

  return { user, yearlyCollections };
}

function computeMetrics(user, yearlyCollections) {
  const todayIST = getISTDateString();
  const yesterdayIST = addDaysISO(todayIST, -1);

  let totalCommits = 0;
  let totalPRs = 0;
  let totalIssues = 0;
  let totalReviews = 0;
  let totalReposCreated = 0;
  let totalRestricted = 0;
  let allTimeContributions = 0;

  const dayMap = new Map();

  for (const { collection } of yearlyCollections) {
    totalCommits += collection.totalCommitContributions || 0;
    totalPRs += collection.totalPullRequestContributions || 0;
    totalIssues += collection.totalIssueContributions || 0;
    totalReviews += collection.totalPullRequestReviewContributions || 0;
    totalReposCreated += collection.totalRepositoryContributions || 0;
    totalRestricted += collection.restrictedContributionsCount || 0;
    allTimeContributions += collection.contributionCalendar?.totalContributions || 0;

    for (const week of collection.contributionCalendar?.weeks || []) {
      for (const day of week.contributionDays || []) {
        if (day.date <= todayIST) {
          const prev = dayMap.get(day.date) || 0;
          dayMap.set(day.date, Math.max(prev, day.contributionCount || 0));
        }
      }
    }
  }

  // Merge rolling 52-week calendar as well
  const rollingWeeks = user.contributionsCollection.contributionCalendar?.weeks || [];
  for (const week of rollingWeeks) {
    for (const day of week.contributionDays || []) {
      if (day.date <= todayIST) {
        const prev = dayMap.get(day.date) || 0;
        dayMap.set(day.date, Math.max(prev, day.contributionCount || 0));
      }
    }
  }

  const sortedDates = [...dayMap.keys()].sort();
  let activeDays = 0;
  let bestDay = { date: null, count: 0 };

  let longestStreak = { count: 0, start: null, end: null };
  let runningCount = 0;
  let runningStart = null;
  let prevDate = null;
  let lastActiveDate = null;

  for (const date of sortedDates) {
    const count = dayMap.get(date) || 0;
    if (count > 0) {
      activeDays += 1;
      lastActiveDate = date;
      if (count >= bestDay.count) {
        bestDay = { date, count };
      }

      if (prevDate && addDaysISO(prevDate, 1) === date) {
        runningCount += 1;
      } else {
        runningCount = 1;
        runningStart = date;
      }
      prevDate = date;

      if (runningCount >= longestStreak.count) {
        longestStreak = {
          count: runningCount,
          start: runningStart,
          end: date,
        };
      }
    } else {
      runningCount = 0;
      runningStart = null;
      prevDate = null;
    }
  }

  // Current streak (includes today if > 0, or up through yesterday if today is 0)
  let currentStreak = { count: 0, start: null, end: null };
  const todayCount = dayMap.get(todayIST) || 0;
  const yesterdayCount = dayMap.get(yesterdayIST) || 0;
  let cursor = todayCount > 0 ? todayIST : yesterdayCount > 0 ? yesterdayIST : null;

  if (cursor) {
    const end = cursor;
    let start = cursor;
    let count = 0;
    while ((dayMap.get(cursor) || 0) > 0) {
      count += 1;
      start = cursor;
      cursor = addDaysISO(cursor, -1);
    }
    currentStreak = { count, start, end };
  }

  // Last 30 days series ending on todayIST
  const last30Days = [];
  let last30Total = 0;
  for (let offset = 29; offset >= 0; offset -= 1) {
    const date = addDaysISO(todayIST, -offset);
    const count = dayMap.get(date) || 0;
    last30Total += count;
    last30Days.push({ date, count });
  }

  // Repositories & languages
  const repoNodes = user.repositories?.nodes || [];
  let totalStars = 0;
  let totalForks = 0;
  const langBytes = new Map();

  for (const repo of repoNodes) {
    totalStars += repo.stargazerCount || 0;
    totalForks += repo.forkCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const langName = edge.node?.name;
      if (!langName) continue;
      const prev = langBytes.get(langName) || { name: langName, color: edge.node.color || '#38bdf8', size: 0 };
      prev.size += edge.size || 0;
      langBytes.set(langName, prev);
    }
  }

  const totalLangSize = [...langBytes.values()].reduce((acc, l) => acc + l.size, 0);
  const topLanguages = [...langBytes.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map((l) => ({
      name: l.name,
      color: l.color,
      pct: totalLangSize > 0 ? (l.size / totalLangSize) * 100 : 0,
    }));

  const createdYearMonth = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    month: 'short',
    year: 'numeric',
  }).format(new Date(user.createdAt));

  return {
    login: user.login,
    name: user.name || user.login,
    createdLabel: createdYearMonth,
    todayIST,
    updatedLabel: formatISTDateTime(),
    totalCommits,
    totalPRs,
    totalIssues,
    totalReviews,
    totalReposCreated,
    totalRestricted,
    allTimeContributions,
    last12MonthsTotal: user.contributionsCollection.contributionCalendar?.totalContributions || 0,
    rollingWeeks,
    publicRepos: user.repositories?.totalCount || 0,
    totalStars,
    totalForks,
    followers: user.followers?.totalCount || 0,
    topLanguages,
    activeDays,
    bestDay,
    lastActiveDate,
    currentStreak,
    longestStreak,
    last30Days,
    last30Total,
  };
}

function renderStatsSvg(m) {
  const width = 495;
  const height = 235;
  const font = `'Segoe UI', -apple-system, BlinkMacSystemFont, Ubuntu, Helvetica, Arial, sans-serif`;
  const mono = `'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace`;

  const statRows = [
    {
      label: 'Total Commits',
      value: formatNumber(m.totalCommits),
      color: '#d4af37',
      icon: `<path d="M8 1.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6.5 4.5a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0z" fill="currentColor"/><path d="M8 7v7.5M3 4.5h2M11 4.5h2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
    },
    {
      label: 'Pull Requests',
      value: formatNumber(m.totalPRs),
      color: '#38bdf8',
      icon: `<circle cx="4" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="4" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4 5.8v4.4M6 4h3.5A2.5 2.5 0 0 1 12 6.5v3.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
    },
    {
      label: 'Code Reviews',
      value: formatNumber(m.totalReviews),
      color: '#2dd4bf',
      icon: `<path d="M2.5 8s2.2-4 5.5-4 5.5 4 5.5 4-2.2 4-5.5 4-5.5-4-5.5-4z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/>`,
    },
    {
      label: 'Issues Opened',
      value: formatNumber(m.totalIssues),
      color: '#38bdf8',
      icon: `<circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/>`,
    },
    {
      label: 'Public Repos',
      value: formatNumber(m.publicRepos),
      color: '#d4af37',
      icon: `<path d="M3 3.2A1.2 1.2 0 0 1 4.2 2h7.6A1.2 1.2 0 0 1 13 3.2v9.6a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 12.8V3.2z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
    },
    {
      label: 'Stars / Forks',
      value: `${formatNumber(m.totalStars)} / ${formatNumber(m.totalForks)}`,
      color: '#d4af37',
      icon: `<path d="M8 1.8l1.85 3.75 4.15.6-3 2.92.71 4.13L8 11.25 4.29 13.2 5 9.07 2 6.15l4.15-.6L8 1.8z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>`,
    },
  ];

  const rowsSvg = statRows
    .map((row, idx) => {
      const y = 66 + idx * 23;
      return `
    <g transform="translate(20, ${y})">
      <g transform="translate(0, -11)" color="${row.color}">${row.icon}</g>
      <text x="24" y="0" fill="#cbd5e1" font-family="${font}" font-size="12" font-weight="500">${escapeXml(row.label)}</text>
      <text x="220" y="0" text-anchor="end" fill="#f8fafc" font-family="${mono}" font-size="12.5" font-weight="700">${escapeXml(row.value)}</text>
    </g>`;
    })
    .join('');

  // Language bar segments
  const barWidth = 200;
  let barCursor = 0;
  const langSegments = m.topLanguages
    .map((lang, idx) => {
      const segW =
        idx === m.topLanguages.length - 1
          ? Math.max(2, barWidth - barCursor)
          : Math.max(4, Math.round((lang.pct / 100) * barWidth));
      const x = barCursor;
      barCursor += segW;
      return `<rect x="${x}" y="0" width="${segW}" height="8" fill="${escapeXml(lang.color)}" />`;
    })
    .join('');

  const langList = m.topLanguages
    .map((lang, idx) => {
      const y = 96 + idx * 19;
      return `
    <g transform="translate(275, ${y})">
      <circle cx="5" cy="-4" r="4" fill="${escapeXml(lang.color)}" />
      <text x="16" y="0" fill="#cbd5e1" font-family="${font}" font-size="11.5" font-weight="500">${escapeXml(lang.name)}</text>
      <text x="200" y="0" text-anchor="end" fill="#94a3b8" font-family="${mono}" font-size="11" font-weight="600">${lang.pct.toFixed(1)}%</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="statsTitle statsDesc">
  <title id="statsTitle">${escapeXml(m.name)} GitHub Statistics</title>
  <desc id="statsDesc">GitHub profile statistics for @${escapeXml(m.login)}: ${m.totalCommits} commits, ${m.totalPRs} PRs, ${m.publicRepos} public repositories.</desc>
  <defs>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#080b10"/>
      <stop offset="100%" stop-color="#0f141d"/>
    </linearGradient>
    <linearGradient id="topAccent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d4af37"/>
      <stop offset="55%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#0d9488"/>
    </linearGradient>
    <clipPath id="langBarClip">
      <rect x="0" y="0" width="${barWidth}" height="8" rx="4"/>
    </clipPath>
  </defs>

  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="url(#cardBg)" stroke="#1e293b" stroke-width="1.5"/>
  <rect x="20" y="0.75" width="${width - 40}" height="2.5" rx="1.25" fill="url(#topAccent)"/>

  <!-- Header -->
  <g transform="translate(20, 29)">
    <rect x="0" y="-14" width="20" height="20" rx="5" fill="#111824" stroke="#d4af37" stroke-opacity="0.45"/>
    <path d="M5.5 -2.5h9M5.5 -6h6M5.5 1h4" stroke="#d4af37" stroke-width="1.5" stroke-linecap="round"/>
    <text x="28" y="0" fill="#d4af37" font-family="${font}" font-size="14.5" font-weight="700" letter-spacing="0.2">GitHub Statistics</text>
  </g>
  <g transform="translate(${width - 20}, 28)">
    <rect x="-126" y="-15" width="126" height="21" rx="10.5" fill="#0c1320" stroke="#38bdf8" stroke-opacity="0.45"/>
    <text x="-63" y="-1" text-anchor="middle" fill="#38bdf8" font-family="${mono}" font-size="10.5" font-weight="600">@${escapeXml(m.login)}</text>
  </g>

  <line x1="20" y1="43" x2="${width - 20}" y2="43" stroke="#1e293b" stroke-width="1"/>

  <!-- Left Metrics Column -->
  ${rowsSvg}

  <!-- Vertical Divider -->
  <line x1="256" y1="53" x2="256" y2="198" stroke="#1e293b" stroke-width="1"/>

  <!-- Right Languages Column -->
  <text x="275" y="64" fill="#38bdf8" font-family="${font}" font-size="12" font-weight="700">Top Languages (Public Repos)</text>
  <g transform="translate(275, 74)" clip-path="url(#langBarClip)">
    <rect x="0" y="0" width="${barWidth}" height="8" fill="#111824"/>
    ${langSegments}
  </g>
  ${langList}

  <!-- All-time Contributions Pill -->
  <rect x="275" y="182" width="200" height="22" rx="6" fill="#0c1119" stroke="#1e293b"/>
  <text x="285" y="196.5" fill="#94a3b8" font-family="${font}" font-size="10.5" font-weight="500">All-Time Contribs</text>
  <text x="465" y="196.5" text-anchor="end" fill="#d4af37" font-family="${mono}" font-size="11" font-weight="700">${escapeXml(formatNumber(m.allTimeContributions))}</text>

  <!-- Footer -->
  <line x1="20" y1="212" x2="${width - 20}" y2="212" stroke="#1e293b" stroke-width="1" stroke-opacity="0.7"/>
  <text x="20" y="226" fill="#64748b" font-family="${font}" font-size="10">Updated ${escapeXml(m.updatedLabel)}</text>
  <text x="${width - 20}" y="226" text-anchor="end" fill="#64748b" font-family="${font}" font-size="10">Source: GitHub GraphQL API</text>
</svg>
`;
}

function renderStreakSvg(m) {
  const width = 495;
  const height = 235;
  const font = `'Segoe UI', -apple-system, BlinkMacSystemFont, Ubuntu, Helvetica, Arial, sans-serif`;
  const mono = `'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace`;

  const currentRangeText =
    m.currentStreak.count > 0
      ? formatDateRange(m.currentStreak.start, m.currentStreak.end)
      : m.lastActiveDate
        ? `Last active: ${formatDisplayDate(m.lastActiveDate, true)}`
        : 'No activity yet';

  const longestRangeText =
    m.longestStreak.count > 0
      ? formatDateRange(m.longestStreak.start, m.longestStreak.end)
      : 'No streak recorded';

  const bestDayText =
    m.bestDay.count > 0
      ? `${m.bestDay.count} (${formatShortDate(m.bestDay.date)})`
      : '0';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="streakTitle streakDesc">
  <title id="streakTitle">${escapeXml(m.name)} GitHub Contribution Streak</title>
  <desc id="streakDesc">All-time contributions: ${m.allTimeContributions}, Current streak: ${m.currentStreak.count} days, Longest streak: ${m.longestStreak.count} days.</desc>
  <defs>
    <linearGradient id="streakBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#080b10"/>
      <stop offset="100%" stop-color="#0f141d"/>
    </linearGradient>
    <linearGradient id="streakAccent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="50%" stop-color="#d4af37"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#d4af37"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>

  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="url(#streakBg)" stroke="#1e293b" stroke-width="1.5"/>
  <rect x="20" y="0.75" width="${width - 40}" height="2.5" rx="1.25" fill="url(#streakAccent)"/>

  <!-- Header -->
  <g transform="translate(20, 29)">
    <rect x="0" y="-14" width="20" height="20" rx="5" fill="#111824" stroke="#d4af37" stroke-opacity="0.45"/>
    <path d="M10 -10c1.8 2.2 3.2 4 3.2 6.2a3.2 3.2 0 1 1-6.4 0c0-1.1.5-2.2 1.2-3.2.2 1 .9 1.6 1.6 1.6-.2-1.6.1-3.1.4-4.6z" fill="#d4af37"/>
    <text x="28" y="0" fill="#d4af37" font-family="${font}" font-size="14.5" font-weight="700" letter-spacing="0.2">Contribution Streak</text>
  </g>
  <g transform="translate(${width - 20}, 28)">
    <rect x="-126" y="-15" width="126" height="21" rx="10.5" fill="#0c1320" stroke="#38bdf8" stroke-opacity="0.45"/>
    <text x="-63" y="-1" text-anchor="middle" fill="#38bdf8" font-family="${mono}" font-size="10.5" font-weight="600">Asia/Kolkata (IST)</text>
  </g>

  <line x1="20" y1="43" x2="${width - 20}" y2="43" stroke="#1e293b" stroke-width="1"/>

  <!-- Left KPI: Total Contributions -->
  <g transform="translate(87, 108)">
    <text x="0" y="0" text-anchor="middle" fill="#f8fafc" font-family="${mono}" font-size="28" font-weight="800">${escapeXml(formatNumber(m.allTimeContributions))}</text>
    <text x="0" y="25" text-anchor="middle" fill="#cbd5e1" font-family="${font}" font-size="12" font-weight="600">Total Contributions</text>
    <text x="0" y="42" text-anchor="middle" fill="#64748b" font-family="${font}" font-size="10.5">${escapeXml(m.createdLabel)} – Present</text>
  </g>

  <line x1="164" y1="56" x2="164" y2="166" stroke="#1e293b" stroke-width="1"/>

  <!-- Center KPI: Current Streak -->
  <g transform="translate(247.5, 96)">
    <circle cx="0" cy="0" r="32" fill="#0c1119" stroke="#1e293b" stroke-width="3.5"/>
    <circle cx="0" cy="0" r="32" fill="none" stroke="url(#ringGrad)" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="0" cy="-32" r="6" fill="#080b10"/>
    <path d="M0 -37.5c1.3 1.6 2.3 2.9 2.3 4.5a2.3 2.3 0 1 1-4.6 0c0-.8.3-1.6.9-2.3.1.7.6 1.2 1.1 1.2-.1-1.2.1-2.3.3-3.4z" fill="#d4af37"/>
    <text x="0" y="8" text-anchor="middle" fill="#d4af37" font-family="${mono}" font-size="24" font-weight="800">${escapeXml(String(m.currentStreak.count))}</text>
    <text x="0" y="49" text-anchor="middle" fill="#f8fafc" font-family="${font}" font-size="12" font-weight="700">Current Streak</text>
    <text x="0" y="65" text-anchor="middle" fill="#94a3b8" font-family="${font}" font-size="10">${escapeXml(currentRangeText)}</text>
  </g>

  <line x1="331" y1="56" x2="331" y2="166" stroke="#1e293b" stroke-width="1"/>

  <!-- Right KPI: Longest Streak -->
  <g transform="translate(408, 108)">
    <text x="0" y="0" text-anchor="middle" fill="#38bdf8" font-family="${mono}" font-size="28" font-weight="800">${escapeXml(String(m.longestStreak.count))}</text>
    <text x="0" y="25" text-anchor="middle" fill="#cbd5e1" font-family="${font}" font-size="12" font-weight="600">Longest Streak</text>
    <text x="0" y="42" text-anchor="middle" fill="#64748b" font-family="${font}" font-size="10.5">${escapeXml(longestRangeText)}</text>
  </g>

  <!-- Summary Strip -->
  <rect x="20" y="176" width="${width - 40}" height="28" rx="8" fill="#0c1119" stroke="#1e293b"/>
  <text x="95" y="194" text-anchor="middle" fill="#94a3b8" font-family="${font}" font-size="11">Active Days: <tspan fill="#f8fafc" font-family="${mono}" font-weight="700">${escapeXml(String(m.activeDays))}</tspan></text>
  <line x1="170" y1="182" x2="170" y2="198" stroke="#1e293b" stroke-width="1"/>
  <text x="255" y="194" text-anchor="middle" fill="#94a3b8" font-family="${font}" font-size="11">Best Day: <tspan fill="#d4af37" font-family="${mono}" font-weight="700">${escapeXml(bestDayText)}</tspan></text>
  <line x1="340" y1="182" x2="340" y2="198" stroke="#1e293b" stroke-width="1"/>
  <text x="408" y="194" text-anchor="middle" fill="#94a3b8" font-family="${font}" font-size="11">30D: <tspan fill="#38bdf8" font-family="${mono}" font-weight="700">${escapeXml(String(m.last30Total))}</tspan></text>

  <!-- Footer -->
  <line x1="20" y1="212" x2="${width - 20}" y2="212" stroke="#1e293b" stroke-width="1" stroke-opacity="0.7"/>
  <text x="20" y="226" fill="#64748b" font-family="${font}" font-size="10">Updated ${escapeXml(m.updatedLabel)}</text>
  <text x="${width - 20}" y="226" text-anchor="end" fill="#64748b" font-family="${font}" font-size="10">Days in ${escapeXml(TIMEZONE)}</text>
</svg>
`;
}

function buildSmoothAreaPath(points, baseY) {
  if (points.length === 0) return { line: '', area: '' };
  if (points.length === 1) {
    const p = points[0];
    return {
      line: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      area: `M ${p.x.toFixed(1)} ${baseY} L ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${p.x.toFixed(1)} ${baseY} Z`,
    };
  }

  let line = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    line += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
  return { line, area };
}

function getHeatmapColor(count, maxCount) {
  if (count <= 0) return '#111824';
  const ratio = maxCount > 0 ? count / maxCount : 0;
  if (ratio <= 0.25) return '#163a5f';
  if (ratio <= 0.5) return '#0284c7';
  if (ratio <= 0.75) return '#38bdf8';
  return '#d4af37';
}

function renderActivityGraphSvg(m) {
  const width = 1000;
  const height = 388;
  const font = `'Segoe UI', -apple-system, BlinkMacSystemFont, Ubuntu, Helvetica, Arial, sans-serif`;
  const mono = `'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace`;

  // Upper 30-day area chart geometry
  const chartX = 56;
  const chartY = 70;
  const chartW = 914;
  const chartH = 110;
  const baseY = chartY + chartH;

  const rawMax = Math.max(...m.last30Days.map((d) => d.count), 1);
  const yMax = Math.max(4, Math.ceil(rawMax / 3) * 3);
  const yTicks = [0, Math.round(yMax / 3), Math.round((2 * yMax) / 3), yMax];

  const points = m.last30Days.map((d, idx) => {
    const x = chartX + (idx / (m.last30Days.length - 1)) * chartW;
    const y = baseY - (d.count / yMax) * chartH;
    return { ...d, x, y };
  });

  const { line: linePath, area: areaPath } = buildSmoothAreaPath(points, baseY);

  const gridLines = yTicks
    .map((val) => {
      const y = baseY - (val / yMax) * chartH;
      return `
    <line x1="${chartX}" y1="${y.toFixed(1)}" x2="${chartX + chartW}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${val === 0 ? 'none' : '4 4'}"/>
    <text x="${chartX - 10}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#64748b" font-family="${mono}" font-size="10">${val}</text>`;
    })
    .join('');

  // X-axis labels every ~5 days + last day
  const labelIndices = [0, 5, 10, 15, 20, 25, 29];
  const xLabels = labelIndices
    .map((idx) => {
      const pt = points[idx];
      return `<text x="${pt.x.toFixed(1)}" y="${baseY + 17}" text-anchor="middle" fill="#64748b" font-family="${mono}" font-size="10">${escapeXml(formatShortDate(pt.date))}</text>`;
    })
    .join('');

  // Data markers (highlight active days in gold, quiet dots on zero days)
  const dotsSvg = points
    .map((pt) => {
      if (pt.count > 0) {
        return `
      <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="#080b10" stroke="#d4af37" stroke-width="2"/>
      <text x="${pt.x.toFixed(1)}" y="${(pt.y - 9).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-family="${mono}" font-size="9.5" font-weight="700">${pt.count}</text>`;
      }
      return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2" fill="#38bdf8" fill-opacity="0.45"/>`;
    })
    .join('');

  // Lower 52-week heatmap geometry
  const weeks = m.rollingWeeks.slice(-53);
  const cellSize = 11;
  const cellGap = 4;
  const step = cellSize + cellGap;
  const gridWidth = weeks.length * step - cellGap;
  const heatX = Math.round((width - gridWidth) / 2) + 12;
  const heatY = 248;

  let maxHeatCount = 0;
  for (const w of weeks) {
    for (const d of w.contributionDays || []) {
      if (d.contributionCount > maxHeatCount) maxHeatCount = d.contributionCount;
    }
  }

  let lastMonthLabel = '';
  let lastMonthWeekIdx = -10;
  const monthLabels = [];
  const cellsSvg = weeks
    .map((w, wIdx) => {
      const x = heatX + wIdx * step;
      const firstDay = w.contributionDays?.[0];
      if (firstDay) {
        const mLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(
          new Date(`${firstDay.date}T00:00:00Z`)
        );
        if (mLabel !== lastMonthLabel && wIdx < weeks.length - 1) {
          if (wIdx - lastMonthWeekIdx < 3 && monthLabels.length > 0) {
            monthLabels.pop();
          }
          monthLabels.push(
            `<text x="${x}" y="${heatY - 8}" fill="#64748b" font-family="${font}" font-size="9.5">${escapeXml(mLabel)}</text>`
          );
          lastMonthLabel = mLabel;
          lastMonthWeekIdx = wIdx;
        }
      }

      return (w.contributionDays || [])
        .filter((d) => d.date <= m.todayIST)
        .map((d) => {
          const y = heatY + d.weekday * step;
          const color = getHeatmapColor(d.contributionCount, maxHeatCount);
          return `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2.5" fill="${color}" stroke="#0f172a" stroke-width="0.6"><title>${escapeXml(d.date)}: ${d.contributionCount} contributions</title></rect>`;
        })
        .join('');
    })
    .join('');

  const legendColors = ['#111824', '#163a5f', '#0284c7', '#38bdf8', '#d4af37'];
  const legendSvg = legendColors
    .map(
      (c, i) =>
        `<rect x="${868 + i * 15}" y="210" width="11" height="11" rx="2.5" fill="${c}" stroke="#1e293b" stroke-width="0.6"/>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="actTitle actDesc">
  <title id="actTitle">${escapeXml(m.name)} Contribution Activity Graph</title>
  <desc id="actDesc">30-day contribution trend (${m.last30Total} contributions) and 52-week contribution heatmap (${m.last12MonthsTotal} contributions).</desc>
  <defs>
    <linearGradient id="actBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#080b10"/>
      <stop offset="100%" stop-color="#0f141d"/>
    </linearGradient>
    <linearGradient id="actAccent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d4af37"/>
      <stop offset="50%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#d4af37"/>
    </linearGradient>
    <linearGradient id="areaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.32"/>
      <stop offset="85%" stop-color="#38bdf8" stop-opacity="0.04"/>
      <stop offset="100%" stop-color="#080b10" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="url(#actBg)" stroke="#1e293b" stroke-width="1.5"/>
  <rect x="24" y="0.75" width="${width - 48}" height="2.5" rx="1.25" fill="url(#actAccent)"/>

  <!-- Header -->
  <g transform="translate(24, 30)">
    <rect x="0" y="-14" width="20" height="20" rx="5" fill="#111824" stroke="#38bdf8" stroke-opacity="0.5"/>
    <path d="M3.5 -2h3l2 -5.5 2.5 9 2 -5 1.5 1.5h2" fill="none" stroke="#38bdf8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="28" y="0" fill="#d4af37" font-family="${font}" font-size="15.5" font-weight="700" letter-spacing="0.2">Contribution Activity Graph</text>
    <text x="255" y="0" fill="#94a3b8" font-family="${font}" font-size="11.5">• Last 30 Days Trend &amp; 52-Week Heatmap</text>
  </g>

  <g transform="translate(${width - 24}, 29)">
    <rect x="-254" y="-15" width="120" height="21" rx="10.5" fill="#0c1320" stroke="#38bdf8" stroke-opacity="0.45"/>
    <text x="-194" y="-1" text-anchor="middle" fill="#38bdf8" font-family="${mono}" font-size="10.5" font-weight="600">30D: ${escapeXml(String(m.last30Total))} contribs</text>
    <rect x="-124" y="-15" width="124" height="21" rx="10.5" fill="#0c1320" stroke="#d4af37" stroke-opacity="0.45"/>
    <text x="-62" y="-1" text-anchor="middle" fill="#d4af37" font-family="${mono}" font-size="10.5" font-weight="600">12M: ${escapeXml(String(m.last12MonthsTotal))} contribs</text>
  </g>

  <line x1="24" y1="45" x2="${width - 24}" y2="45" stroke="#1e293b" stroke-width="1"/>

  <!-- 30-Day Trend Line/Area Chart -->
  ${gridLines}
  <path d="${areaPath}" fill="url(#areaGrad)"/>
  <path d="${linePath}" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  ${dotsSvg}
  ${xLabels}

  <!-- Heatmap Divider & Header -->
  <line x1="24" y1="204" x2="${width - 24}" y2="204" stroke="#1e293b" stroke-width="1"/>
  <text x="24" y="220" fill="#cbd5e1" font-family="${font}" font-size="11.5" font-weight="600">52-Week Contribution Calendar</text>
  <text x="860" y="219.5" text-anchor="end" fill="#64748b" font-family="${font}" font-size="10">Less</text>
  ${legendSvg}
  <text x="950" y="219.5" fill="#64748b" font-family="${font}" font-size="10">More</text>

  <!-- Weekday Labels -->
  <text x="${heatX - 8}" y="${heatY + 1 * step + 9}" text-anchor="end" fill="#64748b" font-family="${font}" font-size="9.5">Mon</text>
  <text x="${heatX - 8}" y="${heatY + 3 * step + 9}" text-anchor="end" fill="#64748b" font-family="${font}" font-size="9.5">Wed</text>
  <text x="${heatX - 8}" y="${heatY + 5 * step + 9}" text-anchor="end" fill="#64748b" font-family="${font}" font-size="9.5">Fri</text>

  ${monthLabels.join('')}
  ${cellsSvg}

  <!-- Footer -->
  <line x1="24" y1="364" x2="${width - 24}" y2="364" stroke="#1e293b" stroke-width="1" stroke-opacity="0.7"/>
  <text x="24" y="378" fill="#64748b" font-family="${font}" font-size="10">Updated ${escapeXml(m.updatedLabel)} • Timezone: ${escapeXml(TIMEZONE)}</text>
  <text x="${width - 24}" y="378" text-anchor="end" fill="#64748b" font-family="${font}" font-size="10">Automated daily sync via GitHub Actions</text>
</svg>
`;
}

async function main() {
  const { user, yearlyCollections } = await fetchGitHubData();
  const metrics = computeMetrics(user, yearlyCollections);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'stats.svg'), renderStatsSvg(metrics), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'streak.svg'), renderStreakSvg(metrics), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'activity-graph.svg'), renderActivityGraphSvg(metrics), 'utf8');

  console.log(
    JSON.stringify(
      {
        login: metrics.login,
        todayIST: metrics.todayIST,
        allTimeContributions: metrics.allTimeContributions,
        last12MonthsTotal: metrics.last12MonthsTotal,
        last30Total: metrics.last30Total,
        currentStreak: metrics.currentStreak,
        longestStreak: metrics.longestStreak,
        totalCommits: metrics.totalCommits,
        totalPRs: metrics.totalPRs,
        publicRepos: metrics.publicRepos,
        topLanguages: metrics.topLanguages.map((l) => `${l.name}:${l.pct.toFixed(1)}%`),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
