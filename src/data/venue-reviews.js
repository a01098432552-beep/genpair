const reviews = new Map([
  ['50c5a00b-a61b-460e-b9f3-71165ca9f50f', {
    from: '2026-12-23', detail: '같은 주소의 영업 안내가 엇갈려요. 영업 정보를 다시 확인할 때까지 새 약속을 제안하지 않아요.',
  }],
]);

export const venueReview = (entityId) => reviews.get(entityId);
export const siteUnderReview = (entityId, today) => {
  const review = venueReview(entityId);
  return review && today >= review.from ? review : null;
};
