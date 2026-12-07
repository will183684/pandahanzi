import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  supabase, getClasses, saveClasses,
  getCurriculum, getClassLessons, getClassCharsBrief, getClassLessonChars,
  startClassLesson, updateClassLesson, completeClassLesson, saveClassLessonChars,
  getClassProgress, markProgress, getProfiles, saveProfile, deleteClassLesson,
  saveSharedAudio, getCharSharedAudios, getSharedAudioByHanzi, getWordAudios, saveAssessmentResult,
  getQuizResults, saveQuizResult, saveQuizFocus,
} from "./supabaseClient";
import { C, ACTIVITIES, DEFAULT_AVATAR } from "./theme";
import { toMeta, progressMap } from "./curriculum";
import { unlockedBlocks, mergeFocus, weakList } from "./quiz";
import { preloadAudio } from "./audio";
import { wordsFor } from "./wordExamples";
import Panda from "./components/Panda";
import { Toast, Shell, BigButton } from "./components/ui";
import ActivityHost from "./activities/ActivityHost";
import Landing from "./screens/Landing";
import StudentHome from "./screens/StudentHome";
import Assessment from "./screens/Assessment";
import Quiz from "./screens/Quiz";
import ReviewHome from "./screens/ReviewHome";
import ArchivePanel from "./screens/ArchivePanel";
import LessonPicker from "./screens/LessonPicker";
import AvatarPicker from "./components/AvatarPicker";
import TeacherArea, { ghostBtn } from "./screens/TeacherArea";

/* ============================================================
   Panda Chinese · 中文识字
   根组件：持有当前班级 + 排课状态，落库到 Supabase，并在
   登录页 / 学生页 / 老师页之间路由。
   课程库（1200 字 / 240 课）是全局只读数据，进程内缓存一次。
   ============================================================ */
/* 一条完成记录的身份：同一节课 + 同一个孩子 + 同一个活动 */
const rowTag = (r) => r.class_lesson_id + "|" + r.student_name + "|" + r.activity_key;
const sameRow = (a) => (b) => rowTag(a) === rowTag(b);

/* 重取回来的数据里补上还没被服务器确认的那几条，否则刚点亮的星星会被抹掉 */
function withPending(rows, pending) {
  if (!pending.size) return rows;
  const have = new Set(rows.map(rowTag));
  const extra = [];
  pending.forEach((tag) => {
    if (have.has(tag)) return;
    const [lessonId, name, key] = tag.split("|");
    extra.push({
      class_lesson_id: Number(lessonId), student_name: name, activity_key: key,
      completed_at: new Date().toISOString(),
    });
  });
  return extra.length ? [...rows, ...extra] : rows;
}

export default function PandaHanziApp() {
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const pushToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }, []);

  // ---- session / class ----
  const [session, setSession] = useState(null);       // {role:'parent'|'teacher'|'admin', name?}
  const [activeClass, setActiveClass] = useState(null);

  // ---- data ----
  const [curriculum, setCurriculum] = useState(null); // 全局课程库
  const [classLessons, setClassLessons] = useState([]);
  const [charsBrief, setCharsBrief] = useState([]);   // 本班所有课的字（无录音，列表预览用）
  const [viewChars, setViewChars] = useState([]);     // 当前查看那节课的完整字表（含录音）
  const [progressRows, setProgressRows] = useState([]);
  const [profiles, setProfiles] = useState({});       // 学生名 -> {avatar}
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [charsTick, setCharsTick] = useState(0);      // 触发重取 viewChars

  // ---- ui ----
  const [activeActivity, setActiveActivity] = useState(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [assessOpen, setAssessOpen] = useState(false);
  const [quizBlock, setQuizBlock] = useState(null);   // 正在做第几张单元小测
  const [fixupOpen, setFixupOpen] = useState(false);  // 正在做错题订正
  const [quizResults, setQuizResults] = useState({}); // {第几张: 上次成绩}
  const [reviewId, setReviewId] = useState(null);     // 回顾中的 class_lesson id

  /* ---------------- 课程库：全局加载一次 ---------------- */
  useEffect(() => {
    let alive = true;
    getCurriculum()
      .then((c) => { if (alive) setCurriculum(c); })
      .catch(() => pushToast("课程库加载失败，请检查网络 ⚠️"));
    return () => { alive = false; };
  }, [pushToast]);

  /* ---------------- 本班数据 ----------------
     下面的加载/订阅只认班级 id，不认 activeClass 这个对象。
     改班名会 setActiveClass 出一个新对象，如果 effect 依赖整个对象，
     每敲一个字都会重新加载一次 —— 界面闪回「正在加载」、tab 被重置，
     表现就是班名根本改不动。 */
  const activeClassId = activeClass ? activeClass.id : null;

  /* 已经点亮、但服务器还没确认的完成记录（"课id|名字|活动"）。
     重取整表时要把它们保住，详见 markComplete。 */
  const pendingRef = useRef(new Set());

  const reload = useCallback(async () => {
    if (!activeClassId) return;
    const lessons = await getClassLessons(activeClassId);
    const ids = lessons.map((l) => l.id);
    const [brief, prog, profs] = await Promise.all([
      getClassCharsBrief(ids), getClassProgress(ids), getProfiles(activeClassId),
    ]);
    setClassLessons(lessons);
    setCharsBrief(brief);
    setProgressRows(withPending(prog, pendingRef.current));
    setProfiles(profs);
  }, [activeClassId]);

  useEffect(() => {
    if (!activeClassId) return undefined;
    let alive = true;
    setLoaded(false);
    reload()
      .then(() => { if (alive) setLoaded(true); })
      .catch(() => {
        if (!alive) return;
        pushToast("连接数据库失败，请检查网络 ⚠️");
        setLoaded(true);
      });
    return () => { alive = false; };
  }, [activeClassId, reload, pushToast]);

  /* ---------------- realtime ---------------- */
  useEffect(() => {
    if (!activeClassId) return undefined;
    let alive = true;
    let timer = null;
    const refetch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!alive) return;
        reload().catch(() => {});
        setCharsTick((t) => t + 1);
      }, 250);
    };
    // class_lesson_chars / lesson_progress 没有 class_id 列，没法按班过滤，
    // 收到任何变更都重取一次；数据量小，代价可以忽略。
    const channel = supabase
      .channel("v2-sync-" + activeClassId)
      .on("postgres_changes",
        { event: "*", schema: "public", table: "class_lessons", filter: `class_id=eq.${activeClassId}` }, refetch)
      .on("postgres_changes", { event: "*", schema: "public", table: "class_lesson_chars" }, refetch)
      .on("postgres_changes", { event: "*", schema: "public", table: "lesson_progress" }, refetch)
      .subscribe();
    return () => { alive = false; if (timer) clearTimeout(timer); supabase.removeChannel(channel); };
  }, [activeClassId, reload]);

  /* ---------------- 派生 ---------------- */
  /* 当前这节课：优先「正在上」的那节；老师点过「完成本课」之后就没有 active 了，
     这时回退到最近上过的一节 —— 否则学生首页会立刻变成「还没安排」，
     想复习刚上完的课只能去翻历史记录。 */
  const currentLesson = useMemo(() => {
    const active = classLessons.find((l) => l.status === "active");
    if (active) return active;
    return classLessons.reduce((best, l) => (!best || l.seq > best.seq ? l : best), null);
  }, [classLessons]);
  /* ---- 单元小测 ----
     课程库的课号 -> 本班上这一课的那条排课。报告里「去复习」要靠它
     才知道该打开哪一节；同一课上过两次就取最近的那次。 */
  const classLessonByNo = useMemo(() => {
    const m = new Map();
    if (!curriculum) return m;
    classLessons.forEach((cl) => {
      const src = cl.lesson_id != null ? curriculum.lessonById.get(cl.lesson_id) : null;
      if (!src) return;
      const prev = m.get(src.lesson_no);
      if (!prev || cl.seq > prev.seq) m.set(src.lesson_no, cl);
    });
    return m;
  }, [classLessons, curriculum]);

  /* 本班学到第几课了 —— 解锁哪几张卷子看它 */
  const maxLessonNo = useMemo(() => {
    let max = 0;
    classLessonByNo.forEach((_, no) => { if (no > max) max = no; });
    return max;
  }, [classLessonByNo]);

  const reviewing = reviewId != null;
  const viewLesson = useMemo(
    () => (reviewing ? classLessons.find((l) => l.id === reviewId) || null : currentLesson),
    [reviewing, reviewId, classLessons, currentLesson]
  );
  const viewLessonId = viewLesson ? viewLesson.id : null;

  /* 当前查看那节课的完整字表（含录音）。
     charsFor 记录 viewChars 属于哪节课 —— 字表是异步到的，不记的话
     在它到达之前学生会闪一下「老师还没安排」。 */
  const [charsFor, setCharsFor] = useState(null);
  useEffect(() => {
    if (!viewLessonId) { setViewChars([]); setCharsFor(null); return undefined; }
    let alive = true;
    getClassLessonChars(viewLessonId)
      .then((cs) => { if (alive) { setViewChars(cs); setCharsFor(viewLessonId); } })
      .catch(() => { if (alive) setCharsFor(viewLessonId); });
    return () => { alive = false; };
  }, [viewLessonId, charsTick]);

  /* 词语和句子里用到、但不在本课字表里的字的录音。
     「小羊」的「小」可能属于别的课，字表里没有它 —— 不单独取一次的话，
     老师明明录过，孩子在拼词语里听到的还是机器音。
     只认词句的文本内容，不认 lesson 对象身份，免得每次重取都重查。 */
  /* 「认一认」翻到背面给每个字一个组词，孩子点一下就念。那些词多半不在
     词语栏里（「力」配「用力」，而本课词语是别的），所以下面取录音时
     必须把它们算进去 —— 只按词语栏取的话，老师明明录了「用力」，
     孩子听到的还是机器音拼出来的。老师端 ContentSettings 用的是同一个
     wordsFor，两边列出来的词一致。 */
  const lessonHanzi = viewChars.map((c) => c.hanzi).join("");
  const exampleWords = useMemo(() => {
    const vocab = (viewLesson && viewLesson.vocab) || [];
    const out = [];
    lessonHanzi.split("").forEach((h) => {
      wordsFor(h, vocab).forEach((w) => {
        if (!vocab.includes(w) && !out.includes(w)) out.push(w);
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonHanzi, viewLesson]);
  const exampleKey = exampleWords.join(" ");

  const vocabKey = viewLesson
    ? (viewLesson.vocab || []).join("") + "|" + (viewLesson.sentence || "")
    : "";
  const [extraAudio, setExtraAudio] = useState({});
  /* 整词录音：L4 起是纯听力，必须用老师念的整词，不能拿单字接 */
  const [wordAudio, setWordAudio] = useState({});
  useEffect(() => {
    /* 等字表到了再取。字表没到时组词推不出来，这一发请求只带词语栏那几个，
       和随后那发完整的并发跑 —— 先发的后回来就把完整结果盖掉了，
       「嘴巴」于是查不到录音、退回机器音。 */
    if (viewLessonId && charsFor !== viewLessonId) return undefined;
    const words = [...((viewLesson && viewLesson.vocab) || []), ...exampleWords];
    if (!words.length) { setWordAudio({}); return undefined; }
    let alive = true;
    getWordAudios(words).then((m) => {
      if (!alive) return;
      const out = {};
      m.forEach((v, w) => { if (v.audio_url) out[w] = v.audio_url; });
      setWordAudio(out);
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocabKey, exampleKey, charsFor, viewLessonId, charsTick]);

  useEffect(() => {
    if (viewLessonId && charsFor !== viewLessonId) return undefined;   // 同上
    const want = Array.from(new Set(
      (vocabKey + exampleKey).split("").filter((c) => /[\u4e00-\u9fa5]/.test(c))
    ));
    if (!want.length) { setExtraAudio({}); return undefined; }
    let alive = true;
    getSharedAudioByHanzi(want)
      .then((m) => {
        if (!alive) return;
        const out = {};
        m.forEach((v, hanzi) => { if (v.audio_url) out[hanzi] = v.audio_url; });
        setExtraAudio(out);
      })
      .catch(() => { /* 查不到就都用机器音 */ });
    return () => { alive = false; };
  }, [vocabKey, exampleKey, charsFor, viewLessonId, charsTick]);

  const viewMeta = useMemo(
    () => toMeta(viewLesson, viewChars, curriculum, extraAudio, wordAudio),
    [viewLesson, viewChars, curriculum, extraAudio, wordAudio]
  );

  /* 课文一到手就开始抓录音 —— 孩子还在首页挑活动的这几秒，正好把这一课的
     音都下到本地，翻开卡片就不用等网络了。 */
  useEffect(() => {
    if (!viewMeta) return;
    preloadAudio(viewMeta.audioMap, viewMeta.chars);
    if (viewMeta.wordAudioMap) preloadAudio(viewMeta.wordAudioMap, null);
  }, [viewMeta]);

  const who = session && session.role === "parent" ? session.name : null;
  const viewProgress = useMemo(
    () => progressMap(progressRows, viewLessonId, ACTIVITIES, who),
    [progressRows, viewLessonId, who]
  );
  const getProgressFor = useCallback(
    (id) => progressMap(progressRows, id, ACTIVITIES, who),
    [progressRows, who]
  );

  const charsByLesson = useMemo(() => {
    const m = new Map();
    charsBrief.forEach((c) => {
      if (!m.has(c.class_lesson_id)) m.set(c.class_lesson_id, []);
      m.get(c.class_lesson_id).push(c);
    });
    m.forEach((list) => list.sort((a, b) => a.pos - b.pos));
    return m;
  }, [charsBrief]);
  const charsOf = useCallback(
    (id) => (charsByLesson.get(id) || []).map((c) => c.hanzi).join(""),
    [charsByLesson]
  );

  /* 历史记录按课程库的课号倒序（课号大的在上面），不是按上课先后。
     按 seq 排看着是乱的；按课号正序排，最近学的沉到最底下，家长每次
     进来都得一路划到底才找得到 —— 而他们要找的几乎总是最新那一课。
     自建的课没有课号，排最后，按上课先后。 */
  const lessonsInOrder = useMemo(() => {
    const noOf = (l) => {
      const src = curriculum && l.lesson_id != null ? curriculum.lessonById.get(l.lesson_id) : null;
      return src ? src.lesson_no : null;
    };
    return classLessons.slice().sort((a, b) => {
      const na = noOf(a), nb = noOf(b);
      if (na == null && nb == null) return b.seq - a.seq;
      if (na == null) return 1;                    // 自建的课始终垫底
      if (nb == null) return -1;
      return na !== nb ? nb - na : b.seq - a.seq;  // 课号大的在前
    });
  }, [classLessons, curriculum]);

  /* ---------------- 老师操作 ---------------- */
  const run = useCallback(async (fn, okMsg, errMsg) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      setCharsTick((t) => t + 1);
      if (okMsg) pushToast(okMsg);
    } catch (e) {
      pushToast(errMsg || "操作失败 ⚠️");
    }
    setBusy(false);
  }, [reload, pushToast]);

  const pickLesson = useCallback((lesson) => {
    setPickerOpen(false);
    run(
      () => startClassLesson(activeClass.id, lesson, classLessons),
      `已选用：${lesson.title || "第" + lesson.lesson_no + "课"} 📚`,
      "选课失败 ⚠️"
    );
  }, [activeClass, classLessons, run]);

  const saveLesson = useCallback((patch) => {
    if (!currentLesson) return;
    run(() => updateClassLesson(currentLesson.id, patch), "已保存 ✅", "保存失败 ⚠️");
  }, [currentLesson, run]);

  const saveChars = useCallback((rows) => {
    if (!currentLesson || !curriculum || !session) return;
    run(
      async () => {
        await saveClassLessonChars(currentLesson.id, rows);
        // 如果老师有录音，也保存到共享音频库（方便其他班级复用）
        if (session.role === "teacher" && session.name) {
          const charMap = new Map(curriculum.characters.map((c) => [c.hanzi, c]));
          for (const row of rows) {
            if (row.audio_url && charMap.has(row.hanzi)) {
              const char = charMap.get(row.hanzi);
              try {
                await saveSharedAudio(char.id, session.name, row.audio_url);
              } catch (e) {
                // 共享音频表不存在时忽略
              }
            }
          }
        }
      },
      null,
      "字表保存失败 ⚠️"
    );
  }, [currentLesson, curriculum, session, run]);

  /* 删掉某一次课（字表和进度靠外键级联）。删的是当前正在上的课时，
     currentLesson 会自动回退到上一次课。 */
  const removeLesson = useCallback((id) => {
    run(() => deleteClassLesson(id), "已删除这次课 🗑️", "删除失败 ⚠️");
    if (reviewId === id) setReviewId(null);
  }, [run, reviewId]);

  const finishLesson = useCallback(() => {
    if (!currentLesson || currentLesson.status !== "active") return;
    run(
      () => completeClassLesson(currentLesson.id),
      "本课已完成 ✅　学生仍可继续复习，直到你选下一课",
      "操作失败 ⚠️"
    );
  }, [currentLesson, run]);

  /* ---------------- 学生完成一个活动 ---------------- */
  /* 孩子在「历史回顾」里重做旧课也算数 —— 记在那节课名下。
     以前这里直接 return，孩子照样看到「太棒了」，但什么都没存下来，
     看上去就像系统漏记了。老师端的回顾仍然是只读的（他们不是学生）。 */
  const markComplete = useCallback((activityIndex) => {
    if (!viewLessonId) return;
    if (!session || session.role !== "parent" || !session.name) return;
    const key = ACTIVITIES[activityIndex].key;
    const name = session.name;
    const lessonId = viewLessonId;
    const row = { class_lesson_id: lessonId, student_name: name, activity_key: key, completed_at: new Date().toISOString() };
    const tag = lessonId + "|" + name + "|" + key;

    /* 先本地点亮星星，同时把这条记进 pendingRef。
       realtime 一有风吹草动就整表重取，重取的 SELECT 可能跑在我们这条
       INSERT 落库之前 —— 不挂起来的话星星会被刚取回的旧数据抹掉。 */
    pendingRef.current.add(tag);
    setProgressRows((prev) => (prev.some(sameRow(row)) ? prev : [...prev, row]));

    markProgress(lessonId, name, key)
      .then(() => { pendingRef.current.delete(tag); })
      .catch(() => {
        // 存不上就把星星收回去，别让孩子以为记下了
        pendingRef.current.delete(tag);
        setProgressRows((prev) => prev.filter((r) => !sameRow(row)(r)));
        pushToast("进度没存上，请检查网络后再做一遍 ⚠️");
      });
  }, [viewLessonId, session, pushToast]);

  /* ---------------- 学生头像 ---------------- */
  /* 在读学员 vs 意向学员：名字在班级名单里就是在读的。
     测评只给意向学员 —— 在读的测出个更高级别，就会引出换班的麻烦，
     而分班本来是教务按课程进度定的，不该由一次五分钟的测验推翻。
     （登录规则保证了这个判断可靠：名单非空时只有名单上的名字进得来，
     名单为空的招生班里，谁都不在名单上。） */
  const isEnrolled = !!(
    activeClass && session && session.role === "parent" && session.name
    && (activeClass.students || []).includes(session.name)
  );

  const myAvatar = (session && session.role === "parent" && session.name
    && profiles[session.name] && profiles[session.name].avatar) || DEFAULT_AVATAR;

  const chooseAvatar = useCallback((a) => {
    if (!activeClass || !session || session.role !== "parent" || !session.name) return;
    const name = session.name;
    setProfiles((prev) => ({ ...prev, [name]: { ...(prev[name] || {}), avatar: a } }));
    setAvatarOpen(false);
    saveProfile(activeClass.id, name, { avatar: a }).catch(() => pushToast("头像保存失败 ⚠️"));
  }, [activeClass, session, pushToast]);

  /* 测评结果落库。存不下也不该挡住孩子看报告 —— 报告是当场算出来的，
     入库只是为了教务那边招生分班时能回看。 */
  const saveAssessment = useCallback((results) => {
    if (!activeClassId || !session || session.role !== "parent" || !session.name) return;
    saveAssessmentResult(activeClassId, session.name, results)
      .catch(() => pushToast("测评结果没能保存，报告仍然有效 ⚠️"));
  }, [activeClassId, session, pushToast]);

  /* 小测成绩：进班时取一次，做完一张存一张。
     存不上不挡报告 —— 报告是当场算出来的，入库只是为了下次能看见上次考了多少。 */
  const studentName = session && session.role === "parent" ? session.name : null;
  useEffect(() => {
    if (!activeClassId || !studentName) { setQuizResults({}); return undefined; }
    let alive = true;
    getQuizResults(activeClassId, studentName)
      .then((r) => { if (alive) setQuizResults(r); })
      .catch(() => { /* 取不到就当没考过 */ });
    return () => { alive = false; };
  }, [activeClassId, studentName]);

  const finishQuiz = useCallback((block, report) => {
    if (!activeClassId || !studentName) return;
    const row = {
      correct: report.correct, total: report.total,
      perLesson: report.perLesson.map((l) => ({ lessonNo: l.lessonNo, correct: l.correct, total: l.total })),
      weak: report.weak,
    };
    /* 记分表立刻更新：孩子马上点「再做一遍」时，错的那几个字就已经加权了 */
    setQuizResults((prev) => ({
      ...prev,
      [String(block)]: { ...row, at: new Date().toISOString() },
      __focus__: mergeFocus(prev.__focus__, report.focus),
    }));
    saveQuizResult(activeClassId, studentName, block, row, report.focus)
      .catch(() => pushToast("小测成绩没能保存，这份报告仍然有效 ⚠️"));
  }, [activeClassId, studentName, pushToast]);

  /* 订正不是一张卷子，不记成绩，只把对错并进记分表 —— 练会了的
     自然从订正单上掉下去。 */
  /* 日常练习里的对错：攒在手里，离开活动时一次性写库。
     孩子一节课点几十下，不能每点一下打一次数据库。 */
  const dailyRef = useRef({});
  const noteAnswer = useCallback((key, right) => {
    if (!key) return;
    const m = dailyRef.current;
    const e = m[key] || (m[key] = { r: 0, w: 0 });
    if (right) e.r += 1; else e.w += 1;
  }, []);

  const flushDaily = useCallback(() => {
    const delta = dailyRef.current;
    dailyRef.current = {};
    if (!Object.keys(delta).length) return;
    if (!activeClassId || !studentName) return;
    setQuizResults((prev) => ({ ...prev, __focus__: mergeFocus(prev.__focus__, delta) }));
    saveQuizFocus(activeClassId, studentName, delta).catch(() => { /* 练习本身已经记下了，这个丢了不提示孩子 */ });
  }, [activeClassId, studentName]);

  const finishFixup = useCallback((report) => {
    if (!activeClassId || !studentName) return;
    setQuizResults((prev) => ({ ...prev, __focus__: mergeFocus(prev.__focus__, report.focus) }));
    saveQuizFocus(activeClassId, studentName, report.focus)
      .catch(() => pushToast("订正记录没能保存 ⚠️"));
  }, [activeClassId, studentName, pushToast]);

  const lessonTitleOf = useCallback((lessonNo) => {
    const cl = classLessonByNo.get(lessonNo);
    if (cl && cl.title) return cl.title;
    if (!curriculum) return `第${lessonNo}课`;
    const src = (curriculum.lessons || []).find((l) => l.lesson_no === lessonNo);
    return src ? (src.title || `第${lessonNo}课`) : `第${lessonNo}课`;
  }, [classLessonByNo, curriculum]);

  const reviewIdOf = useCallback((lessonNo) => {
    const cl = classLessonByNo.get(lessonNo);
    return cl ? cl.id : null;
  }, [classLessonByNo]);

  /* ---------------- 进出班级 ---------------- */
  const enterClass = useCallback((cls, sess) => {
    setLoaded(false);
    setClassLessons([]); setCharsBrief([]); setViewChars([]); setProgressRows([]);
    setActiveClass(cls);
    setSession(sess);
    setReviewId(null); setActiveActivity(null); setArchiveOpen(false); setPickerOpen(false);
    setQuizBlock(null); setQuizResults({});
  }, []);

  /* 清掉班级相关的一切，但可以选择保留登录身份 */
  const resetClassState = useCallback(() => {
    setActiveClass(null); setLoaded(false);
    setClassLessons([]); setCharsBrief([]); setViewChars([]); setProgressRows([]); setProfiles({});
    setReviewId(null); setActiveActivity(null); setArchiveOpen(false);
    setPickerOpen(false); setAvatarOpen(false); setQuizBlock(null); setQuizResults({});
  }, []);

  const logout = useCallback(() => {
    setSession(null);
    resetClassState();
  }, [resetClassState]);

  /* 只退出这个班，身份还在 —— 回到「选择班级」那一屏，不用重新输口令 */
  const leaveClass = useCallback(() => {
    resetClassState();
  }, [resetClassState]);

  const saveAllClasses = useCallback((nlist) => {
    saveClasses(nlist).catch(() => pushToast("班级保存失败 ⚠️"));
    setActiveClass((a) => {
      if (!a) return a;
      const mine = nlist.find((c) => c.id === a.id);
      return mine ? { ...a, ...mine } : a;
    });
  }, [pushToast]);

  const openReview = useCallback((id) => {
    setReviewId(id); setArchiveOpen(false); setActiveActivity(null);
  }, []);
  const exitReview = useCallback(() => { setReviewId(null); setActiveActivity(null); }, []);

  /* --------------------------- RENDER --------------------------- */

  if (!activeClass) {
    return (
      <Shell>
        <Landing onEnter={enterClass} pushToast={pushToast} session={session} />
        <Toast msg={toast} />
      </Shell>
    );
  }

  if (!loaded) {
    return (
      <Shell>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "48px 0" }}>
          <div style={{ animation: "pa-jump 1.2s ease-in-out infinite" }}><Panda sz={110} ex="curious" /></div>
          <p style={{ color: "#8A8276" }}>正在加载…</p>
        </div>
        <Toast msg={toast} />
      </Shell>
    );
  }

  const reviewBanner = reviewing ? (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
      background: "#FBEFCB", borderBottom: `2px solid ${C.gold}`, padding: "10px 16px", flexWrap: "wrap",
    }}>
      <span style={{ fontWeight: 800, color: "#8a6d12" }}>
        🔒 回顾模式 · {viewLesson ? viewLesson.title : ""}
      </span>
      <button onClick={exitReview} style={ghostBtn}>返回本课 ↩</button>
    </div>
  ) : null;

  const archive = archiveOpen ? (
    <ArchivePanel
      lessons={lessonsInOrder} currentId={currentLesson ? currentLesson.id : null}
      charsOf={charsOf} getProgress={getProgressFor}
      onClose={() => setArchiveOpen(false)} onReview={openReview}
      canDelete={!!session && session.role !== "parent"} onDelete={removeLesson}
    />
  ) : null;

  /* ---------------- 老师 / 教务 ---------------- */
  if (session.role === "teacher" || session.role === "admin") {
    return (
      <Shell banner={reviewBanner}>
        {reviewing && viewMeta ? (
          activeActivity == null ? (
            <ReviewHome meta={viewMeta} onOpenActivity={setActiveActivity} onExit={exitReview} />
          ) : (
            <ActivityHost activityIndex={activeActivity} meta={viewMeta} readOnly
              onComplete={() => {}} onBack={() => setActiveActivity(null)} />
          )
        ) : (
          <TeacherArea
            role={session.role}
            className={activeClass.name}
            roster={activeClass.students || []}
            activeClassId={activeClass.id}
            classLessons={classLessons}
            charsOf={charsOf}
            session={session}
            lesson={currentLesson}
            chars={viewChars}
            charsFor={charsFor}
            progressRows={progressRows}
            profiles={profiles}
            level={viewMeta ? viewMeta.level : null}
            curriculum={curriculum}
            myClassIds={session.role === "teacher" ? (session.classIds || []) : null}
            maxLessonNo={maxLessonNo}
            busy={busy}
            onOpenPicker={() => setPickerOpen(true)}
            onSaveLesson={saveLesson}
            onSaveChars={saveChars}
            onCompleteLesson={finishLesson}
            /* 「课程编辑」自己存自己的库，存完让 App 重新拉一遍班级数据 */
            onAfterSave={() => { reload().catch(() => {}); setCharsTick((t) => t + 1); }}
            onOpenArchive={() => setArchiveOpen(true)}
            onLogout={logout}
            onLeaveClass={leaveClass}
            onSaveClasses={saveAllClasses}
            pushToast={pushToast}
          />
        )}
        {pickerOpen && curriculum && (
          <LessonPicker
            curriculum={curriculum} classLessons={classLessons} busy={false}
            onPick={pickLesson} onClose={() => setPickerOpen(false)}
          />
        )}
        {archive}
        <Toast msg={toast} />
      </Shell>
    );
  }

  /* ---------------- 家长 / 学生 ---------------- */
  /* 测评必须排在下面那两个提前 return 之前。它不依赖排课，而招生测评走的
     正是「新建的空班级、一节课都没有」—— 排在后面的话，孩子点了测一测
     会被「老师还没安排本周内容」那一屏拦住，界面纹丝不动。 */
  if (assessOpen && !isEnrolled) {
    return (
      <Shell>
        <Assessment
          curriculum={curriculum}
          currentLevel={viewMeta ? viewMeta.level : null}
          studentName={session.name}
          onExit={() => setAssessOpen(false)}
          onFinish={saveAssessment}
        />
        <Toast msg={toast} />
      </Shell>
    );
  }

  /* 这节课的字表还在路上 —— 显示加载中，别误报「没安排」 */
  if (viewLesson && charsFor !== viewLesson.id) {
    return (
      <Shell banner={reviewBanner}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "48px 0" }}>
          <div style={{ animation: "pa-jump 1.2s ease-in-out infinite" }}><Panda sz={110} ex="curious" /></div>
          <p style={{ color: "#8A8276" }}>正在加载…</p>
        </div>
        <Toast msg={toast} />
      </Shell>
    );
  }

  if (!reviewing && (!viewMeta || viewMeta.chars.length === 0)) {
    return (
      <Shell banner={reviewBanner}>
        <div style={{ textAlign: "center", padding: "40px 16px" }}>
          <Panda sz={130} avatar={myAvatar} />
          <h2 style={{ fontSize: 22, marginBottom: 6 }}>老师还没安排本周内容</h2>
          <p style={{ color: "#8A8276" }}>过一会儿再来看看吧 🐼</p>
          <div style={{ display: "flex", justifyContent: "center", gap: 12, marginTop: 16, flexWrap: "wrap" }}>
            {/* 测评不依赖排课 —— 新生入学测评走的正是这一屏：
                教务建个空班级让家长登进来，这个班还没有任何课。
                这里不放入口的话，招生测评根本进不去。 */}
            {!isEnrolled && (
              <BigButton color={C.gold} light onClick={() => setAssessOpen(true)}>📋 测一测</BigButton>
            )}
            <BigButton color={C.bamboo} light onClick={() => setArchiveOpen(true)}>📚 历史记录</BigButton>
            <BigButton color={C.bamboo} light onClick={logout}>退出登录</BigButton>
          </div>
        </div>
        {archive}
        <Toast msg={toast} />
      </Shell>
    );
  }

  if (fixupOpen) {
    return (
      <Shell>
        <Quiz
          curriculum={curriculum} fixup maxLessonNo={maxLessonNo}
          studentName={session.name} focus={quizResults.__focus__}
          lessonTitleOf={lessonTitleOf} reviewIdOf={reviewIdOf}
          onReview={(id) => { setFixupOpen(false); openReview(id); }}
          onFinish={finishFixup}
          onExit={() => setFixupOpen(false)}
        />
        <Toast msg={toast} />
      </Shell>
    );
  }

  if (quizBlock != null) {
    return (
      <Shell>
        <Quiz
          curriculum={curriculum} block={quizBlock} studentName={session.name}
          lastResult={quizResults[String(quizBlock)]} focus={quizResults.__focus__}
          lessonTitleOf={lessonTitleOf} reviewIdOf={reviewIdOf}
          onReview={(id) => { setQuizBlock(null); openReview(id); }}
          onFinish={(report) => finishQuiz(quizBlock, report)}
          onExit={() => setQuizBlock(null)}
        />
        <Toast msg={toast} />
      </Shell>
    );
  }

  return (
    <Shell banner={reviewBanner}>
      {activeActivity == null ? (
        reviewing ? (
          /* 回顾模式也用孩子自己的头像；老师端那个 ReviewHome 不传，保持品牌熊猫 */
          <ReviewHome
            meta={viewMeta} progress={viewProgress} avatar={myAvatar}
            onOpenActivity={setActiveActivity} onExit={exitReview}
          />
        ) : (
          <StudentHome
            studentName={session.name} meta={viewMeta} progress={viewProgress} readOnly={false}
            avatar={myAvatar} onChangeAvatar={() => setAvatarOpen(true)}
            onOpenActivity={setActiveActivity} onOpenArchive={() => setArchiveOpen(true)}
            onOpenAssessment={isEnrolled ? null : () => setAssessOpen(true)} onLogout={logout}
            quizBlocks={unlockedBlocks(maxLessonNo)} quizResults={quizResults}
            onOpenQuiz={setQuizBlock}
            weakCount={weakList(quizResults.__focus__).length}
            onOpenFixup={() => setFixupOpen(true)}
          />
        )
      ) : (
        <ActivityHost
          /* 学生自己重做旧课也计入那节课，所以这里不是只读 */
          activityIndex={activeActivity} meta={viewMeta} readOnly={false}
          done={!!viewProgress[activeActivity]} avatar={myAvatar}
          onComplete={markComplete} onAnswer={noteAnswer}
          onBack={() => { flushDaily(); setActiveActivity(null); }}
        />
      )}
      {archive}
      {avatarOpen && (
        <AvatarPicker current={myAvatar} onPick={chooseAvatar} onClose={() => setAvatarOpen(false)} />
      )}
      <Toast msg={toast} />
    </Shell>
  );
}
