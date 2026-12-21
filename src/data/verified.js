export const SOURCE = 'https://www.genrank.com';
export const WEEK = '2026-12-20';

const tourism = 'https://korean.visitkorea.or.kr/detail/ms_detail.do?cotid=';
const city = 'https://www.yongin.go.kr/user/bbs/BD_selectBbs.do?q_bbsCode=1076&q_clCode=1&q_bbscttSn=';
const sources = {
  gahye: [
    {
      title: '한국관광공사 가혜리',
      url: tourism + '3c592d51-8dd0-4de5-aea8-1dda44f95e77',
      detail: '실내 연못과 브런치 안내. ChatGPT가 인용한 페이지와 같습니다.',
    },
    {
      title: '경기도 가혜리 방문 안내',
      url: 'https://gnews.gg.go.kr/news/news_detail.do?newsType=N&number=202510310943231305C049&s_code=C049',
      detail: '실내 연못, 브런치, 도로명주소를 함께 안내합니다.',
    },
  ],
  lime: [
    { title: '용인시 라임그라스 소개', url: city + '20241004143130235', detail: '주소와 주차를 안내합니다.' },
    { title: '다이닝코드 공개 메뉴', url: 'https://www.diningcode.com/profile.php?rid=lZU3pba8z4EX', detail: '브런치 메뉴가 공개되어 있습니다.' },
  ],
  time: [
    { title: '용인시 타임투비 소개', url: city + '20250920104846622', detail: '2025년 9월 안내의 비스트로 마지막 주문은 오후 3시입니다.' },
    { title: '한국관광공사 타임투비', url: tourism + '7bc0d310-3b29-4c8a-a218-c3ef1a0ec25c', detail: '카페와 식사 공간을 구분해서 안내합니다.' },
  ],
  ondam: [{ title: '충남 관광 카페 온담', url: 'https://tour.chungnam.go.kr/prog/rst/kor/sub02_01_01/view.do?rstNo=526', detail: '신방동 주소를 확인했으며 연못은 확인하지 못했습니다.' }],
};

const observation = (id, venue, reason, model, ...extra) => {
  const [detail, image] = extra;
  return { id, venue, reason, model, detail, image };
};

export const VERIFIED_EDITIONS = {
  'gg-gimpo': {
    week: WEEK,
    version: 'v7.2',
    questions: [
      observation('gimpo-pond', '푸른한옥', '연못', 'Gemini', '한옥 마당의 연못이 있는 곳을 소개했어요.', '/art/gimpo-pond.webp'),
      observation('gimpo-brunch', '카페 드 첼시', '브런치', 'ChatGPT', '브런치에 정원 산책을 곁들이는 코스를 소개했어요.', '/art/gimpo-brunch.webp'),
    ],
    places: [
      {
        id: 'gahye',
        name: '가혜리',
        entityRef: '8f7a8d2f',
        coverageReview: { responses: 6, mentions: 5, individualCounts: { 연못: 3, 브런치: 2 }, together: 0 },
        address: '경기도 김포시 대곶면 덕포진로103번길 84',
        verified: true,
        facts: [
          { reason: '연못', model: 'ChatGPT', detail: '가혜리 내부에 연못을 둔 공간이라고 설명했어요.' },
          { reason: '브런치', model: 'Google AI 개요', detail: '가혜리의 브런치와 파스타를 소개했어요.' },
        ],
        sources: sources.gahye,
        image: '/art/gimpo-together.webp',
        note: '같은 주의 두 AI 설명과 공개 관광 안내에서 두 이유를 확인했습니다. 방문할 날의 운영과 주문은 매장 안내를 확인해 주세요.',
      },
    ],
  },
  'gg-yongin': {
    week: WEEK,
    version: 'v7.2',
    questions: [
      observation('yongin-parking', '라임그라스', '주차', 'Google AI 개요', '주차가 가능한 카페로 소개했어요.'),
      observation('yongin-brunch', 'SETT', '브런치', 'ChatGPT', '브런치를 먹기 좋은 곳으로 소개했어요.'),
      observation('yongin-bamboo', '타임투비', '대나무 숲', 'Claude', '대나무가 보이는 카페를 소개했어요.'),
      observation('yongin-time', '타임투비', '오후 4시 브런치', 'Google AI 개요', '카페 영업과 브런치를 함께 소개했어요. 주문 마감 시각은 별도 확인이 필요해요.'),
    ],
    places: [
      {
        id: 'lime',
        name: '라임그라스',
        entityRef: '6af9d070',
        address: '경기도 용인시 한터로 529-9',
        verified: true,
        facts: [
          { reason: '주차', model: 'Google AI 개요', detail: '주차 가능이라고 소개했어요.' },
          { reason: '브런치', model: '네이버 AI 브리핑', detail: '라임그라스를 브런치 장소로 소개했어요.' },
        ],
        sources: sources.lime,
        note: '용인시 주차 안내와 민간 공개 메뉴를 대조했습니다. 방문일의 주차 공간과 주문은 매장에 확인해 주세요.',
      },
      {
        id: 'time',
        name: '타임투비',
        verified: false,
        facts: [
          { reason: '대나무 숲', model: 'Claude', detail: '대나무 숲을 소개했어요.' },
          { reason: '오후 4시 브런치', model: 'Google AI 개요', detail: '카페 영업시간과 브런치 정보가 함께 나왔지만 주문시간은 확인되지 않았어요.' },
        ],
        sources: sources.time,
        note: '오후 4시에 브런치를 주문할 수 있는지 확인이 필요해요. 카페와 비스트로의 운영시간을 따로 살펴보세요.',
      },
    ],
  },
  cheonan: {
    week: WEEK,
    version: 'v7.2',
    questions: [
      observation('cheonan-pond', '카페 온담', '연못', 'Gemini', '목천읍 등 외곽에 있는 장소로 소개했어요.'),
      observation('cheonan-brunch', '카페 온담', '브런치', 'ChatGPT', '신방동에 있다고 소개했어요.'),
    ],
    places: [
      {
        id: 'ondam',
        name: '카페 온담',
        entityRef: '8c9cfe63',
        verified: false,
        facts: [
          { reason: '연못', model: 'Gemini', detail: '설명에서 지역이 외곽으로 표시됐어요.' },
          { reason: '브런치', model: 'ChatGPT', detail: '신방동으로 소개했어요.' },
        ],
        sources: sources.ondam,
        note: '두 답에서 지점 위치가 다르게 나타났어요. 신방동 주소에서 연못과 브런치가 모두 제공되는지는 확인이 필요해요.',
      },
    ],
  },
};

export function questionUrl(region) {
  return `${SOURCE}/ko-kr/q/places-cafes--${encodeURIComponent(region)}`;
}
