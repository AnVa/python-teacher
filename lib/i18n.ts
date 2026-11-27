// Static UI-chrome translations. Not the tutor's own replies (those come from the model in the target
// language, see lib/langchain/agent.ts) — just the fixed interface text (buttons, labels, statuses) shown
// on every page except the home page (the home page has no per-user language yet, since no profile is
// picked there). The floating "terminal"/"chat" toggle buttons on the lesson page are deliberately NOT
// translated (kept English in all languages) on purpose.
export type UiLanguage = "English" | "Spanish" | "Russian";

const STRINGS = {
  allTopicsButton: { English: "📋 All topics", Spanish: "📋 Todos los temas", Russian: "📋 Все темы" },
  next: { English: "Next", Spanish: "Siguiente", Russian: "Далее" },
  completeCheckFirst: {
    English: "Complete the check above first",
    Spanish: "Completa la verificación de arriba primero",
    Russian: "Сначала выполните проверку выше",
  },
  preparingRest: {
    English: "Preparing the rest of the lesson...",
    Spanish: "Preparando el resto de la lección...",
    Russian: "Готовим продолжение урока...",
  },
  preparingMaterial: {
    English: "The tutor is preparing the material...",
    Spanish: "El tutor está preparando el material...",
    Russian: "Учитель готовит материал...",
  },
  modelLoading: {
    English: "The tutor is waking up — this can take up to a minute...",
    Spanish: "El tutor se está despertando, puede tardar hasta un minuto...",
    Russian: "Учитель просыпается — это может занять до минуты...",
  },
  ollamaDown: {
    English: "Ollama is not responding — check that it is running.",
    Spanish: "Ollama no responde: comprueba que esté en ejecución.",
    Russian: "Ollama не отвечает — проверьте, что она запущена.",
  },
  chatDrawerTitle: { English: "Chat with the tutor", Spanish: "Chatea con el tutor", Russian: "Чат с учителем" },
  terminalDrawerTitle: {
    English: "Terminal: model and request activity",
    Spanish: "Terminal: actividad del modelo y solicitudes",
    Russian: "Терминал: активность модели и запросов",
  },
  allTopicsDrawerTitle: { English: "All topics", Spanish: "Todos los temas", Russian: "Все темы" },
  loading: { English: "Loading...", Spanish: "Cargando...", Russian: "Загрузка..." },
  close: { English: "✕ Close", Spanish: "✕ Cerrar", Russian: "✕ Закрыть" },
  check: { English: "Check", Spanish: "Comprobar", Russian: "Проверить" },
  selectAll: { English: "Select all that apply", Spanish: "Selecciona todas las que correspondan", Russian: "Выберите все подходящие" },
  outputLabel: { English: "Output:", Spanish: "Salida:", Russian: "Вывод:" },
  checking: { English: "Checking...", Spanish: "Comprobando...", Russian: "Проверяем..." },
  running: { English: "Running...", Spanish: "Ejecutando...", Russian: "Выполняем..." },
  suggestBroken: {
    English: "The suggested solution doesn't compile, so it wasn't put in the editor. Try 'Suggest a solution' again.",
    Spanish: "La solución sugerida no compila, así que no se pasó al editor. Prueba 'Sugerir una solución' de nuevo.",
    Russian: "Предложенный вариант не компилируется, поэтому в редактор он не попал. Нажмите «Предложить вариант» ещё раз.",
  },
  suggestSolution: { English: "💡 Suggest a solution", Spanish: "💡 Sugerir una solución", Russian: "💡 Предложить вариант" },
  suggestTitle: {
    English: "If the exercise is boring or already clear — the tutor will put a ready solution in the editor",
    Spanish: "Si el ejercicio es aburrido o ya está claro — el tutor pondrá una solución lista en el editor",
    Russian: "Если задание скучное или уже всё понятно — учитель подставит готовое решение в редактор",
  },
  tutorThinking: { English: "Generating a solution...", Spanish: "Generando una solución...", Russian: "Генерирую решение..." },
  tutorReviewing: {
    English: "The tutor is reviewing the solution...",
    Spanish: "El tutor está revisando la solución...",
    Russian: "Учитель проверяет решение...",
  },
  tutorFeedback: { English: "Tutor's feedback", Spanish: "Comentarios del tutor", Russian: "Отзыв учителя" },
  noFeedback: {
    English: "No feedback received — you can continue and ask in chat.",
    Spanish: "No se recibieron comentarios — puedes continuar y preguntar en el chat.",
    Russian: "Отзыв не получен — можно продолжить и уточнить в чате.",
  },
  fixErrorFirst: {
    English: "The code didn't run successfully — fix the error above and check again before the tutor reviews it.",
    Spanish: "El código no se ejecutó correctamente — corrige el error de arriba y vuelve a comprobar antes de que el tutor lo revise.",
    Russian: "Код не выполнился без ошибок — исправь ошибку выше и проверь снова, прежде чем учитель посмотрит решение.",
  },
  askFollowUp: {
    English: "Ask a follow-up question about the current topic or your code — the tutor can see what's on your screen right now.",
    Spanish: "Haz una pregunta de seguimiento sobre el tema actual o tu código — el tutor puede ver lo que hay en tu pantalla ahora mismo.",
    Russian: "Задай уточняющий вопрос по текущей теме или коду — учитель видит, что сейчас у тебя на экране.",
  },
  send: { English: "Send", Spanish: "Enviar", Russian: "Отправить" },
  windowHint: {
    English: "The program's window opens on the computer that runs the app. Close it, or press Stop, to finish.",
    Spanish: "La ventana del programa se abre en el ordenador donde funciona la aplicación. Ciérrala o pulsa Detener para terminar.",
    Russian: "Окно программы открывается на компьютере, где запущено приложение. Чтобы завершить, закрой окно или нажми «Стоп».",
  },
  stopButton: { English: "■ Stop", Spanish: "■ Detener", Russian: "■ Стоп" },
  runButton: { English: "▶ Run", Spanish: "▶ Ejecutar", Russian: "▶ Выполнить" },
  resetOriginal: {
    English: "↺ Reset to original code",
    Spanish: "↺ Restablecer código original",
    Russian: "↺ Вернуть исходный код",
  },
  outputPlaceholder: {
    English: "Program output will appear here.",
    Spanish: "La salida del programa aparecerá aquí.",
    Russian: "Здесь появится вывод программы.",
  },
  inputPlaceholder: {
    English: "The program may ask for input — type your answer here and press Enter",
    Spanish: "El programa puede pedir datos — escribe tu respuesta aquí y presiona Enter",
    Russian: "Программа может запросить ввод — впишите ответ сюда и нажмите Enter",
  },
  correct: { English: "Correct!", Spanish: "¡Correcto!", Russian: "Верно!" },
  incorrect: { English: "Incorrect.", Spanish: "Incorrecto.", Russian: "Неверно." },
  result: { English: "Result", Spanish: "Resultado", Russian: "Результат" },
  outOf: { English: "out of", Spanish: "de", Russian: "из" },
  starterCodePlaceholder: {
    English: "# Write your code here\n",
    Spanish: "# Escribe tu código aquí\n",
    Russian: "# Напиши свой код здесь\n",
  },
  notStarted: { English: "not started", Spanish: "no iniciado", Russian: "не начато" },
  inProgress: { English: "in progress", Spanish: "en progreso", Russian: "в процессе" },
  completedStatus: { English: "completed", Spanish: "completado", Russian: "завершено" },
  needsReview: { English: "needs review", Spanish: "necesita repaso", Russian: "требует повторения" },
} as const;

// Keys are checked at compile time: a typo in t("...") is a type error, not a missing label at runtime.
export type UiStringKey = keyof typeof STRINGS;

// Any language other than Spanish/Russian (or a missing one) falls back to English.
export function t(key: UiStringKey, language: string): string {
  const entry = STRINGS[key];
  const lang: UiLanguage = language === "Spanish" || language === "Russian" ? language : "English";
  return entry[lang] ?? entry.English;
}
