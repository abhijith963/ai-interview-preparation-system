// Stable, deliberately experience-focused prompts. HR evidence never becomes technical skill evidence.
export const ROUND_PACKS = ['TECHNICAL', 'HR', 'BEHAVIORAL', 'MIXED'];
export const PRACTICE_STYLES = ['NEUTRAL', 'CONCISE', 'SUPPORTIVE', 'DETAIL_PROBE'];
export const ROUND_TYPES = ['TECHNICAL', 'SCREENING', 'HIRING_MANAGER', 'BEHAVIORAL', 'CLOSING'];

const prompts = {
  SCREENING: [
    'Describe a project or experience that led you to pursue this kind of role. What did you contribute and learn?',
    'Tell me about a time you had to learn an unfamiliar skill. What did you do and what happened?',
    'Describe a goal you set for yourself during a project. How did you work toward it and what was the result?',
    'Tell me about a time your priorities changed. How did you adjust and what was the outcome?',
    'Describe an experience where you sought feedback. What action did you take and what changed?',
  ],
  HIRING_MANAGER: [
    'Tell me about a project where you had to balance speed and quality. What choices did you make and what happened?',
    'Describe a time you took ownership of a difficult task. What actions did you take and what was the outcome?',
    'Tell me about a time you had incomplete information but still needed to make progress. What did you do?',
    'Describe a project decision you would revisit. What did you learn and what would you change?',
    'Tell me about a time you had to coordinate work with others. How did you contribute and what resulted?',
  ],
  BEHAVIORAL: [
    'Tell me about a time you worked through a disagreement with a teammate. What did you do and what happened?',
    'Describe a time you faced a setback on a project. What action did you take and what was the result?',
    'Tell me about a time you helped someone overcome a challenge. What was your role and what happened?',
    'Describe a time you made a mistake in your work. How did you respond and what did you learn?',
    'Tell me about a time you had to meet a tight deadline. How did you prioritize and what was the outcome?',
    'Describe a time you explained a difficult idea to someone. What approach did you use and what happened?',
    'Tell me about a time you received constructive criticism. What did you change and what was the result?',
    'Describe a time you had to adapt to an unexpected change. What actions did you take?',
    'Tell me about a time you improved a process. What did you do and how did you assess the result?',
    'Describe a time you worked with someone whose approach differed from yours. How did you reach an outcome?',
  ],
  CLOSING: [
    'Describe an experience that changed how you approach your work. What did you learn and apply afterward?',
    'Tell me about a goal you want to develop next. What have you already done and what will you try next?',
    'Describe a recent accomplishment that is meaningful to you. What was your contribution and what did you learn?',
    'Tell me about a time you reflected on a project after it ended. What did you change in your next project?',
    'Describe a challenging learning experience. What helped you make progress and what was the result?',
  ],
};

const hindiPrompts = {
  SCREENING: [
    'किसी ऐसे प्रोजेक्ट या अनुभव के बारे में बताइए जिसने आपको इस भूमिका की ओर प्रेरित किया। आपने क्या योगदान दिया और क्या सीखा?',
    'ऐसा समय बताइए जब आपको कोई नया कौशल सीखना पड़ा। आपने क्या किया और परिणाम क्या रहा?',
    'किसी प्रोजेक्ट में तय किए गए लक्ष्य के बारे में बताइए। आपने उसके लिए क्या किया और परिणाम क्या रहा?',
    'ऐसा समय बताइए जब आपकी प्राथमिकताएँ बदल गईं। आपने कैसे बदलाव किया और क्या परिणाम हुआ?',
    'किसी ऐसे अनुभव के बारे में बताइए जब आपने प्रतिक्रिया मांगी। आपने क्या बदलाव किया और क्या परिणाम हुआ?',
  ],
  HIRING_MANAGER: [
    'किसी प्रोजेक्ट के बारे में बताइए जिसमें गति और गुणवत्ता के बीच संतुलन बनाना था। आपने क्या निर्णय लिए और क्या हुआ?',
    'ऐसा समय बताइए जब आपने किसी कठिन कार्य की जिम्मेदारी ली। आपने क्या किया और परिणाम क्या रहा?',
    'ऐसा समय बताइए जब अधूरी जानकारी के बावजूद आपको आगे बढ़ना पड़ा। आपने क्या किया?',
    'अपने किसी प्रोजेक्ट के ऐसे निर्णय के बारे में बताइए जिसे आप बदलना चाहेंगे। आपने क्या सीखा?',
    'ऐसे समय के बारे में बताइए जब आपको दूसरों के साथ काम का समन्वय करना पड़ा। आपका योगदान और परिणाम क्या था?',
  ],
  BEHAVIORAL: [
    'किसी टीम सदस्य से असहमति के अनुभव के बारे में बताइए। आपने क्या किया और उसका परिणाम क्या रहा?',
    'किसी प्रोजेक्ट में आई बाधा के बारे में बताइए। आपने क्या कदम उठाए और क्या परिणाम हुआ?',
    'ऐसा समय बताइए जब आपने किसी व्यक्ति को चुनौती पार करने में मदद की। आपकी भूमिका क्या थी?',
    'अपने काम में हुई किसी गलती के बारे में बताइए। आपने कैसे प्रतिक्रिया दी और क्या सीखा?',
    'कम समय सीमा वाले किसी अनुभव के बारे में बताइए। आपने प्राथमिकताएँ कैसे तय कीं और परिणाम क्या रहा?',
    'ऐसा समय बताइए जब आपने किसी को कठिन विचार समझाया। आपने कौन सा तरीका अपनाया और क्या हुआ?',
    'रचनात्मक आलोचना मिलने का कोई अनुभव बताइए। आपने क्या बदला और परिणाम क्या रहा?',
    'किसी अप्रत्याशित बदलाव से तालमेल बैठाने का अनुभव बताइए। आपने क्या कदम उठाए?',
    'किसी प्रक्रिया में सुधार करने का अनुभव बताइए। आपने क्या किया और परिणाम कैसे समझा?',
    'ऐसे व्यक्ति के साथ काम करने का अनुभव बताइए जिसका तरीका आपसे अलग था। आप परिणाम तक कैसे पहुँचे?',
  ],
  CLOSING: [
    'ऐसे अनुभव के बारे में बताइए जिसने आपके काम करने का तरीका बदला। आपने क्या सीखा और बाद में कैसे अपनाया?',
    'किसी ऐसे लक्ष्य के बारे में बताइए जिस पर आप आगे काम करना चाहते हैं। अब तक आपने क्या किया है?',
    'अपनी किसी महत्वपूर्ण उपलब्धि के बारे में बताइए। आपका योगदान क्या था और आपने क्या सीखा?',
    'किसी प्रोजेक्ट के बाद आपने जो समीक्षा की उसके बारे में बताइए। अगले प्रोजेक्ट में क्या बदला?',
    'सीखने के किसी कठिन अनुभव के बारे में बताइए। किससे मदद मिली और क्या परिणाम हुआ?',
  ],
};

const mixedRounds = ['SCREENING', 'TECHNICAL', 'TECHNICAL', 'TECHNICAL', 'TECHNICAL', 'HIRING_MANAGER', 'HIRING_MANAGER', 'BEHAVIORAL', 'BEHAVIORAL', 'CLOSING'];
const hrRounds = ['SCREENING', 'SCREENING', 'SCREENING', 'HIRING_MANAGER', 'HIRING_MANAGER', 'HIRING_MANAGER', 'BEHAVIORAL', 'BEHAVIORAL', 'CLOSING', 'CLOSING'];
const stylePrefixes = { NEUTRAL: '', CONCISE: 'Briefly, ', SUPPORTIVE: 'Take your time. ', DETAIL_PROBE: 'Be specific about your choices. ' };
const hindiStylePrefixes = { NEUTRAL: '', CONCISE: 'संक्षेप में बताइए। ', SUPPORTIVE: 'आराम से बताइए। ', DETAIL_PROBE: 'अपने निर्णयों का विवरण दीजिए। ' };

export const roundForPosition = (pack, position) => {
  if (!ROUND_PACKS.includes(pack) || !Number.isInteger(position) || position < 1 || position > 10) throw new RangeError('Invalid round selection.');
  if (pack === 'TECHNICAL') return 'TECHNICAL';
  if (pack === 'BEHAVIORAL') return 'BEHAVIORAL';
  return (pack === 'MIXED' ? mixedRounds : hrRounds)[position - 1];
};

export const selectHrQuestion = ({ pack, position, previousItems, practiceStyle = 'NEUTRAL', language = 'en' }) => {
  const roundType = roundForPosition(pack, position);
  if (roundType === 'TECHNICAL') return null;
  if (!PRACTICE_STYLES.includes(practiceStyle)) throw new RangeError('Invalid practice style.');
  const ordinal = previousItems.filter((item) => item.roundType === roundType).length;
  if (!['en', 'hi'].includes(language)) throw new RangeError('Unsupported interview language.');
  const baseQuestion = (language === 'hi' ? hindiPrompts : prompts)[roundType][ordinal];
  const questionText = baseQuestion && `${(language === 'hi' ? hindiStylePrefixes : stylePrefixes)[practiceStyle]}${baseQuestion}`;
  if (!questionText) throw new RangeError('No unused prompt is available for this round.');
  return { roundType, questionText };
};
