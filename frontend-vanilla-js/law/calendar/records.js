const start = "2025-01-01";
// 만 건이 넘는 기록에서 같은 날짜가 반복되므로 판정 결과를 기억한다
const checked = new Map();
// 흔한 공식 주소는 정규식으로 끝내고, 그 밖의 모양만 URL로 다시 따진다
const official = /^https:\/\/(?:[a-z0-9-]+\.)*(?:assembly|law|lawmaking)\.go\.kr\//;
function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    let valid = checked.get(value);
    if (valid === undefined) {
        const date = new Date(value + "T00:00:00Z");
        valid = Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
        checked.set(value, valid);
    }
    return valid;
}
function isOfficial(url) {
    if (official.test(url))
        return true;
    const link = new URL(url);
    return link.protocol === "https:" && !link.username && !link.password && /(^|\.)(assembly\.go\.kr|law\.go\.kr|lawmaking\.go\.kr)$/.test(link.hostname);
}
export function parseSnapshot(raw, source, partial = false) {
    if (!raw || typeof raw !== "object")
        throw new Error("자료 형식을 확인해 주세요.");
    const snapshot = raw;
    const { asOf, coverage } = snapshot;
    const rows = snapshot[source];
    if (!isDate(asOf) || typeof coverage !== "string" || !coverage.trim() || !Array.isArray(rows) || (!rows.length && !partial)) {
        throw new Error("수록 범위를 확인할 수 없습니다.");
    }
    const events = new Map();
    const publications = new Map();
    for (const row of rows) {
        if (!row || typeof row !== "object")
            throw new Error("잘못된 입법 기록입니다.");
        const { title, number, url } = row;
        if (typeof title !== "string" || !title.trim() || typeof number !== "string" || !number.trim() || typeof url !== "string") {
            throw new Error("입법 기록의 필수 항목이 비었습니다.");
        }
        if (!isOfficial(url)) {
            throw new Error("공식 원문 주소를 확인할 수 없습니다.");
        }
        const add = (kind, date) => {
            if (!isDate(date))
                throw new Error("입법 기록의 날짜를 확인해 주세요.");
            if (date < start)
                return;
            const id = kind === "proposed" ? "bill/" + number : [kind, date, number, title].join("/");
            const event = { id, kind, date, title, number, url };
            if (kind === "promulgated") {
                const publicationId = [kind, date, number].join("/");
                let versions = publications.get(publicationId);
                if (!versions) {
                    versions = new Map();
                    publications.set(publicationId, versions);
                }
                const indirect = row.indirect === true;
                if (!versions.has(title) || !indirect)
                    versions.set(title, { event, indirect });
            }
            else if (!events.has(id)) {
                events.set(id, event);
            }
        };
        if (source === "bills") {
            add("proposed", row.proposed);
        }
        else {
            add("promulgated", row.promulgated);
            if (row.effective)
                add("effective", row.effective);
        }
    }
    for (const [id, versions] of publications) {
        const batch = Array.from(versions.values()).sort((a, b) => Number(a.indirect) - Number(b.indirect) || a.event.title.localeCompare(b.event.title, "ko"));
        const [first, ...others] = batch;
        events.set(id, {
            ...first.event,
            id,
            indirectOnly: first.indirect,
            related: others.map(({ event }) => ({ title: event.title, url: event.url })),
        });
    }
    return { events: Array.from(events.values()), asOf, coverage };
}
// 받은 파일은 다시 받지 않는다. 실패한 요청은 남기지 않아 다시 시도할 수 있다
const files = new Map();
function readFile(file, signal) {
    if (!files.has(file)) {
        files.set(file, fetch(new URL("../data/" + file, import.meta.url), { signal }).then((response) => {
            if (!response.ok)
                throw new Error("자료를 불러올 수 없습니다.");
            return response.json();
        }).catch((error) => {
            files.delete(file);
            throw error;
        }));
    }
    return files.get(file);
}
// 법률안은 만 건이 넘어 배포 때 제안 월별로 나눈다. months가 null이면 전부 읽는다
async function readBills(months, signal) {
    let index;
    try {
        index = await readFile("bills/index.json", signal);
    }
    catch {
        // 나누지 않은 개발용 원본은 통째로 읽는다
        return parseSnapshot(await readFile("bills.json", signal), "bills");
    }
    const wanted = index.months.filter((month) => !months || months.includes(month));
    const parts = await Promise.all(wanted.map((month) => readFile("bills/" + month + ".json", signal)));
    return parseSnapshot({ asOf: index.asOf, coverage: index.coverage, bills: parts.flat() }, "bills", true);
}
async function readGazette(signal) {
    const response = await fetch(new URL("../data/gazette-preview.json", import.meta.url), { signal });
    if (!response.ok)
        return;
    const entry = await response.json();
    if (!entry || !isDate(entry.issueDate) || !isDate(entry.checkedOn) ||
        typeof entry.issueNumber !== "string" || !/^\d+$/.test(entry.issueNumber) ||
        !Number.isSafeInteger(entry.lawCount) || entry.lawCount < 0 ||
        entry.url !== "https://gwanbo.go.kr/user/pblicteNoti/tomorrowOfctt.do")
        return;
    return entry;
}
export async function loadLegislation(signal, months = null) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted)
        abort();
    const timeout = window.setTimeout(abort, 45000);
    try {
        const [bills, laws, gazette] = await Promise.allSettled([
            readBills(months, controller.signal),
            readFile("law-calendar.json", controller.signal).then((raw) => parseSnapshot(raw, "laws")),
            readGazette(controller.signal),
        ]);
        if (signal.aborted || (bills.status === "rejected" && laws.status === "rejected")) {
            throw new Error("입법 자료를 불러오지 못했습니다.");
        }
        const missing = "자료를 불러오지 못했습니다.";
        const billData = bills.status === "fulfilled" ? bills.value : null;
        const lawData = laws.status === "fulfilled" ? laws.value : null;
        const dates = [billData?.asOf, lawData?.asOf].filter((s) => !!s);
        return {
            asOf: dates.sort()[dates.length - 1],
            gazette: gazette.status === "fulfilled" ? gazette.value : undefined,
            coverage: {
                proposed: billData ? billData.asOf + " 기준. " + billData.coverage : missing,
                promulgated: lawData ? lawData.asOf + " 기준. " + lawData.coverage : missing,
                effective: lawData ? lawData.asOf + " 기준. " + lawData.coverage : missing,
            },
            events: [...(billData?.events ?? []), ...(lawData?.events ?? [])],
            warning: !billData ? "법률안 제안 자료를 불러오지 못했습니다." : !lawData ? "법률 공포·시행 자료를 불러오지 못했습니다." : undefined,
        };
    }
    finally {
        signal.removeEventListener("abort", abort);
        window.clearTimeout(timeout);
    }
}
