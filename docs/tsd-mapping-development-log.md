# TSD 공간정보 맵핑 개발 기록

## 2026-12-04 — 대과제 07
- 범위: 맵핑 전용 브랜치. 운영 배포 및 공통 배너 변경 금지.
- 기존 회귀 오류: Actions 47117199116 (#301), Chromium offscreen WebGL2 isolated test 의존성 누락, 픽셀 0/state failed. 수정 ff4f0ad1675255d2d5670bea64f2d59d83cccb14 (시험 함수 의존성 연결, 기존 판정 유지). 재검증 47121655053 (#302): Chromium/Firefox/WebKit 및 evidence 성공, Chromium 실제 픽셀 readback 로그 확인.
- 실제 DEM/위성영상 카메라 광학 시험 47117345191 성공: PC/모바일 뷰포트 위성영상 응답 51/29, 수평 화각 60.012819/60.094701도(목표 60), 피치 -90/-60 및 방위 90, 가상비행 통과. 실제 드론/센서 시험 아님.
- DEM 광선 47117198933, 요구 고도 47117198939, MVP 47117198978 성공. 합성 지형 표본 기반 시험과 실제 지형 시험을 구별.
- 3818b01a55586fd9e40f589a37192eccd75f1038: 신규 GSD→AGL→생성 경로→DEM 고도 검토/취소/적용→출력 잠금 브라우저 시험 코드 저장. 실제 결과 미확인. Chromium/Firefox/WebKit 사용 예정, 실제 DEM 독립 디코딩 및 원본 WP 보존 검사. 현재 HTML 변경 없음. 고도 적용 후 출력 잠금 해소를 위한 재검증 연동은 미완료.
- 대과제 07 진행 중. 다음: 신규 종단시험 결과 확인 및 오류 해결, 남은 고도 적용/검증 연동과 요구사항 통합 검증. 완료 후 점검용 HTML 제공 및 대과제 08 QGC 기준 튜토리얼. 사용자 배포 승인 전 운영 배포 금지.

## 2026-12-04 — 대과제 07 후속
- 실제 DEM 고도 적용 종단시험 47149376918 성공: Chromium/Firefox/WebKit 각 36개 WP, 최소 예상 AGL 60.001 m. 고도 적용 후 출력 잠금 유지, 실제 비행 미검증.
- GSD 독립 입력 정합성 및 계산 기준 표시 추가: 5ae49362d4e14154aca6574edb18d5f2087c5c8a. 입력 중 AGL 환산값 차이를 표시하며 변경 확정 시 기존 양방향 계산 유지. 신규 회귀검증 및 충돌 표시 독립 시험 필요. 기존 출력 잠금을 임의 해제하지 않음.
- 미완료: 고도 적용 후 배터리/복귀/프로토콜 재검증 연동, 입력 충돌 처리의 명시적 적용 검증. 대과제 07 유지. 08 튜토리얼 및 운영 배포 미착수.


## 2026-12-04 — 대과제 07 회귀검증 확인
- 기준 HEAD d883826e4a82984f070ac9c6b35586df8aec31fc, 기능 커밋 5ae49362d4e14154aca6574edb18d5f2087c5c8a.
- Actions DEM 광선 47151548255, 고도 검토 47151548029, MVP 47151548296: success. KMZ 47151548190: browser (webkit): in_progress/미확정, browser (chromium): completed/success, browser (firefox): completed/success. 근거 https://github.com/LWHFPV/TSD-FPV/actions/runs/47151548190
- Chromium 합성 지형 3D 스크린샷 업로드 성공; 실제 지형 광학 종단시험과 구별. GSD 충돌 전용 시험 및 고도 적용 후 배터리/복귀/프로토콜 재검증 연동은 이번 회차 미실행. 기능 소스 수정 없음. 출력 잠금 유지. 다음: 07 잔여 구현 및 독립 시험, 08 진입 보류. 운영 배포 없음.

## 2026-12-04 02:12 KST — 대과제 07
- GSD 정합성 기능 커밋 5ae49362d4e14154aca6574edb18d5f2087c5c8a의 전체 교차 브라우저 47151548190, DEM 광선 47151548255, 고도 검토 47151548029, MVP 47151548296 모두 success 확인.
- 독립 GSD 정합성 시험 워크플로 추가 a642f0030b281a555cdad75a4a5a751677914a8a: 기존 광학/경계 검증 유지, 4개 입력 충돌, 누락 입력, 읽기 전용 표시, 명시적 변경 기준, ATL 보존 검사. 실행 결과 미확인.
- 고도 보정 후 출력 재검증은 미완료, 기존 출력 잠금 유지. 이번 회차 기능 HTML 수정/운영 배포 없음. 대과제 07 계속, 08 튜토리얼 대기.


## 2026-12-04 08:30 KST — 대과제 07 미해결 항목 재시험
- 기준 HEAD 16cb15a6a10713e19e04b1ebf7b93be8c8059b13. GSD 독립시험 47159861473, 기존 DEM 고도 적용 시험 47149376918 모두 success 확인. 변경 없는 통과 항목 별도 재실행하지 않음.
- 소스 원인 후보: tsd-universal-mission-planner.html L670–689, L1325–1332. applyTerrainAltitude()는 markMappingPlanStale() 후 고도 변경 및 출력 잠금을 수행하며 validateMappingForExport()는 재생성을 요구함. 고도 유지 재검증 경로 미구현. 안전 잠금 유지.
- 재현 시험 추가 커밋 b7f17a65706b8bd985444d12fdc227013e54392b: .github/workflows/mission-planner-altitude-revalidation-gap.yml. 기존 시험을 보존하고 실제 DEM 독립 디코딩, 3개 브라우저에서 적용 후 재생성 시 좌표·고도 보존 및 출력 상태를 대조하는 실패 판정 추가. 기존 통과 항목 반복은 재현 상태 구성에 필요한 범위로 한정. 위성 타일은 기존 시험과 동일한 합성 fixture; 실제 지형 렌더링 및 물리 비행 시험과 구별. 결과: [{"id":47228622248,"status":"in_progress","conclusion":null,"name":"TSD Mapping altitude revalidation gap reproduction"}]. 
- 실제 기능 수정 및 배터리·복귀·프로토콜 재검증 미완료. 다음: 신규 재현 결과와 로그 확인 후 고도 보존 재검증 경로 구현 및 동일 시험. 08 진입 금지, 운영 배포 및 타 페이지 변경 없음.

## 2026-12-04 09:17 KST — 대과제 07
- 47228622248 failure 실제 로그: chromium/firefox/webkit 모두 same_geometry=true, changed_count=0, export_enabled=false. 고도 소실은 해당 시험에서 입증되지 않았으며 출력 재검증 경로 부재 확인. 47159861473 GSD 독립시험 success 확인.
- a2c63542e755dc94daeb0f0a86c25045416c68b0: 보정된 WP를 유지한 복귀 직선 DEM 표본 이격 및 수평/수직/정지시간 합산, 입력 배터리 시간 한도 비교 UI 구현. 입력 RTH 및 상승/하강률 변경 시 검토 무효화. 실제 복귀 동작·장애물·기체 성능·프로토콜 보정 후 출력 검증 미완료이므로 기존 출력 잠금 유지.
- 42dda6dd86a79ea83a186b1112258a4ff029460a: 3개 브라우저 실제 DEM 기반 재검토 시험 추가(누락 입력 차단, WP 보존, 복귀고도 변경, 출력 잠금 확인). 결과 미확인, 신규 회귀검증 필요. 기존 실패 기록 유지. 07 미완료, 08 대기, 운영 배포 없음.

## 2026-12-04 — 대과제 07 보정 임무 재검토 후속
- 실제 DEM 기반 3개 브라우저 보정 경로 유지 및 복귀/시간 재검토 47235154021 success: 각각 WP 36, 목표 AGL 60.001m, 출항/직선 복귀 최소 표본 AGL 60.00m, 복귀 ATL 63.3m, 검토 3.14분. 출력 잠금 유지, 실제 RTH/배터리 미검증. MVP 47235114729, 교차 브라우저 47235114861, 광선 47235114726, 고도 47235114829 모두 success.
- d23afa28ea9bdcd37c9b4a538906ffe20d0f3cba: 보정 ATL의 실제 WPML 직렬화 후보를 시험 전용 격리 상태에서 독립 Python XML 분석으로 비교하는 workflow 추가. 3개 브라우저의 실제 DEM 보정 경로, 좌표/고도/속도/사진 수/복귀 높이 확인 예정. 생산 코드의 출력 잠금은 변경하지 않았고 실제 파일 전송 없음. 시험 결과 미확인. 남은 과제: 프로토콜 결과 확인, 승인 범위 내 안전한 재검증 연동. 08 대기.


## 2026-12-04 09:32 KST — 대과제 07 재검증
- 47228622248 실패 로그 재확인: 3개 브라우저 same_geometry=True, changed_count=0, export_enabled=False, AssertionError / exit code 1. 단, 기존 시험의 재생성 클릭은 확인 대화상자 수락 처리가 없으므로 실제 재생성 후 고도 보존/출력 상태로 해석할 수 없음(Playwright 기본 대화상자 dismiss). 기존 실패 기록 보존, 재생성 대신 새 보정 경로 검토 기능으로 검증. 임의 출력 잠금 해제 금지.
- a2c63542e755dc94daeb0f0a86c25045416c68b0 회귀시험 47235114726, 47235114829, 47235114729, 47235114861 및 42dda6dd86a79ea83a186b1112258a4ff029460a 신규 실제 DEM 검토 시험 47235154021: Actions success. 물리 배터리·복귀·프로토콜 실제 수락 검증 아님.
- 신규 원인 분석: terrainAltitudeReviewKey()가 위치/고도/타입만 포함한 routeElevationKey()를 사용해 WP 정지시간·속도·촬영 동작 편집 시 이전 검토 키가 유지되는 문제. 독립 JS 축소 재현에서 holdSeconds 0→15 변경에도 기존 키 동일, 전체 WP 키는 변경 확인. 브라우저 재현 결과는 아직 없음.
- d4bb3b0193a70afceea51f2a0acaa780c5c0bf2c: WP 전체 임무 속성을 검토 키에 포함해 고도 적용 전 검토 및 적용 후 시간 검토를 무효화하도록 수정. 다른 페이지, 배너, 출력 안전 잠금 변경 없음. 25bb64df0b08e0b3be4512eb6db4e5a7120daf26: 기존 브라우저 시험을 유지하며 정지시간 편집 후 검토 무효화, 고도 및 편집값 보존, 재검토, 출력 잠금 검사 추가. 해당 신규 커밋 push Actions 조회 당시 run 미반환; 결과 미확정(통과 아님).
- 다음: 신규 회귀 및 3개 브라우저 결과 확인, 보정 ATL의 프로토콜별 정합성 및 미검증 항목 해결. 07 미완료, 08 보류. 실제 비행 미검증, 운영 배포 없음.

## 2026-12-04 — 대과제 07 보정 KMZ 초안
- 47237285447, 47237475529 success 로그 확인. Chromium/Firefox/WebKit 각각 36 WP 보정 ATL, 좌표, 속도, 사진 수, RTH WPML 직렬화 시험 통과. 해당 직렬화 시험은 격리 fixture, 실제 조종기 수락/비행 아님.
- 0213c2df68007cf1a5c906eae3f785ec8122abd7: 검토 완료한 Air 3 보정 경로의 검토 전용 KMZ 저장 버튼 추가. 현재 설정으로 재생성한 기준 경로의 좌표/속도/촬영/정지/방향 동일성, DEM 최소 AGL, 복귀 높이, 검토 시간 한도, 최신 키 조건 확인. 기존 실행 출력·직접 전송 잠금 유지, 검토 초안의 실제 조종기 수락 및 RTH 미검증. 지원 범위 Air 3에 한정, 타 기체 미검증. 검토 키에 영역 및 이륙 고도 설정 포함.
- 8c275b7f1c1581f5e441f0f674b2dac02417a2d7: 실제 다운로드 경로, 취소, ZIP CRC/DEFLATE, XML 보정 고도 대조, 낮은 RTH 차단, 직접 전송 잠금 3개 브라우저 시험 추가. 결과 미확인. 일반 출력 및 조종기 직접 전송 잠금 유지. 07 미완료, 08 대기. 운영 배포 없음.


## 2026-12-04 — 사용자 추가 진행 지침: 대안 경로 자동 전환
- 동일 원인·동일 방법을 반복하고 대과제 07 전체를 정체시키지 말 것. 실패 후보를 커밋으로 보존하고 현재 방법과 다른 독립 구현/검증 경로를 같은 회차에 검토·실행할 것. 미해결은 기록하되 같은 대과제 내 독립적으로 진행 가능한 하위 공정은 계속 수행한다.
- 고도 보정 후 프로토콜 연동: 기존 경로 재생성을 반복하는 대신 (A) 보정 WP의 불변 스냅샷과 재검증 증빙을 분리, (B) 기존 지원 포맷의 변환기와 독립 XML/JSON/WPL 파서를 이용한 비전송 검증, (C) 외부 실행 환경 접근이 가능하면 해당 공식 프로그램 또는 SITL로 교차검증. 실제 검증 없는 실행 출력 잠금 해제 금지. Litchi/QGIS/FlyPath 등은 문제 적합성·라이선스·실행 가능성에 따라 선택하고 미실행은 미검증 처리.
- 대과제 07 완료 조건과 운영 배포 금지, 타 페이지 변경 금지, 매시간 한 대과제 규칙은 그대로 유지. 위 대안은 아직 실행 결과가 아닌 다음 회차 실행 지침이다.

## 2026-12-04 — 대과제 07 수치 독립검증
- 실제 HEAD HTML blob 3b782b7e466cbbb3dacd495dd5c520baaba56fbe에서 distanceMeters 및 calculateCorrectedRouteReview 함수 원문을 추출해 별도 V8 실행 환경에서 직접 평가. 구면 거리 100m×2 및 복귀 200m, 무풍 5m/s, ATL 50/70/60m, 복귀 80m, 상승률 2m/s·하강률 1m/s, 정지 5초. 독립 계산값 수평 80초, 수직 135초, 정지 5초, 총 220초, 최소 이격 30/20m, 60% 예산 360초 일치. 예산 초과 판정 및 DEM 누락 거부 포함 9/9 통과. 합성 입력의 수치 연산 시험이며 실제 비행 아님.
- d4bb3b0193a70afceea51f2a0acaa780c5c0bf2c 교차 브라우저 47237508125 success 확인. 새 KMZ 후보 commit-specific Actions 조회: [{"id":47238647460,"name":"TSD Mission Planner MVP validation","status":"in_progress","conclusion":null},{"id":47238647470,"name":"TSD Mapping DEM camera ray verification","status":"completed","conclusion":"success"},{"id":47238647519,"name":"TSD Mission Planner real-browser KMZ validation","status":"in_progress","conclusion":null},{"id":47238647497,"name":"TSD Mapping terrain altitude review verification","status":"completed","conclusion":"success"},{"id":47238642646,"name":"TSD Mapping corrected KMZ draft download verification","status":"in_progress","conclusion":null}]. 완료하지 않은 시험은 통과 판정하지 않음.
- 보정 KMZ 다운로드 실제 종단시험 미확정 시 07 유지, 08 대기. HTML 변경 및 운영 배포 없음.

## 2026-12-04 — 대과제 07 프로토콜별 보정 검증
- Actions 47238642646 실제 Air 3 검토 KMZ 다운로드 종단시험 success; 47238647460 MVP, 47238647470 DEM 광선, 47238647519 교차 브라우저, 47238647497 고도 검토 모두 success 확인. 개별 다운로드 로그 조회 중 ReadTimeout 발생, 작업 전체 판정과 구별.
- 8cd21c4c763819eda88c5f8c4d3ae4c30b0675b7: 기존 검증된 QGC .plan 및 Mission Planner WPL 직렬화기에 독립 합성 경사 DEM 기반 200 WP 보정 경로를 연결한 검증 workflow 추가. 보정 ATL/좌표/속도/촬영/정지값 보존, PX4 미검증 촬영 명령 거부, 종료 명령 부재 별도 검출. 실제 비행·GCS 수락 및 자동 복귀 미검증, 생산 코드 및 출력 잠금 변경 없음. 신규 시험 상태 []. 다음: 해당 결과 확인 및 종료 명령/지원 범위 검토. 07 유지, 08 대기, 운영 배포 없음.


## 2026-12-04 — 대과제 07 프로토콜 독립 대조 후속
- 보정 KMZ 다운로드 검증 47238642646: commit 8c275b7f1c1581f5e441f0f674b2dac02417a2d7의 push Actions 결과 completed/success 확인. 세부 job 로그 조회 ReadTimeout으로 이번 회차 개별 로그 재확인 불가. MVP 47238647460, KMZ 회귀 47238647519 job 조회도 ReadTimeout; 새 통과 판정 보류.
- 대안 경로 실제 실행: HTML blob 3b782b7e466cbbb3dacd495dd5c520baaba56fbe의 qgcPlan(), confirmedHomeAmsl(), missionPlannerWpl() 원문을 추출하여 독립 V8 환경에서 실행. 합성 보정 ATL 60/73.125/52.875m, HOME AMSL 142.25m, 사진 2개, 속도 3/4m/s. QGC JSON 및 WPL 110을 독립 파싱해 좌표/ATL/프레임/홈/사진 및 미지원 입력 차단 12/12 통과. PX4 사진 명령 거부 확인. 단, RTL을 포함하지 않은 입력은 두 포맷 모두 RTL 명령 미생성 확인; RTH 검토 고도를 실제 임무 동작으로 보장할 수 없음. 기존 출력 제한 유지.
- 실제 QGC/Mission Planner 프로그램 수락 및 실비행 미검증. 이번 회차 기능 소스 변경 없음. 다음: 보정 경로의 지원 포맷별 검토 전용 연동과 실제 브라우저/프로토콜 회귀검증. 07 미완료, 08 보류, 운영 배포 없음.


## 2026-12-04 — 대과제 07 횡풍 및 배터리 시간 검토 수정
- QGC/WPL 200 WP 검증 커밋 8cd21c4c763819eda88c5f8c4d3ae4c30b0675b7 push Actions 조회 결과 []: 실행 미확정, 통과 처리하지 않음.
- 기존 보정 경로 재검토 함수 calculateCorrectedRouteReview()의 legTime()에서 횡풍에 대한 기수 보정에 필요한 속도 성분을 제외하지 않아 비행시간 과소평가. 원문과 수정 후보를 동일 V8 환경에서 실행하여 합성 왕복 200m, 가정 대기속도 5m/s, 횡풍 4m/s, ATL 50m에서 기존 수평시간 40초, 독립 풍속 삼각형 계산 및 수정 결과 66.6667초 확인. 수직 50초 동일. 기존 총 90초→116.6667초. 무풍, 정/배풍, 불가능 횡풍 차단 등 5/5 대조 통과. 실제 기체 대기속도/지상속도 제어 및 에너지 소비 검증은 아님.
- f65ab8906e2e2796c537e5d89e6c42cf55cd9a21: 보정 경로 검토에서 sqrt(speed²−cross²)+along으로 가정 지상속도 계산 및 유효성 차단 수정. 기존 일반 맵핑 생성기, 출력 제한, 타 페이지/배너 변경 없음. 58ee543db007e301fabf42724c5a0e1f1e5ea5e3: 독립 Node 수치 검증 workflow 추가, 108초 배터리 시간 한도 경계와 DEM 누락도 검사. 기존 시험 보존. Actions 조회 결과 [{"sha":"f65ab8906e2e2796c537e5d89e6c42cf55cd9a21","runs":[]},{"sha":"58ee543db007e301fabf42724c5a0e1f1e5ea5e3","runs":[]}]. 실행 미확정 결과는 통과 아님.
- 다음: 신규 수치 및 기존 브라우저 회귀 결과 확인, 프로토콜별 검토 전용 연동 잔여 항목 해결. 07 미완료, 08 진입 보류, 운영 배포 없음.


## 2026-12-04 — 대과제 07 ArduPilot 보정 초안 연동
- 횡풍 수정 f65ab8906e2e2796c537e5d89e6c42cf55cd9a21, 수치시험 58ee543db007e301fabf42724c5a0e1f1e5ea5e3, 200 WP 직렬화 시험 8cd21c4c763819eda88c5f8c4d3ae4c30b0675b7의 push Actions 재조회 결과 모두 []; 실행 결과 미확정.
- 1f2316a794208adfde99ff0dffdd60d992181653: 기존 ArduPilot QGC PLAN/Mission Planner WPL 변환기를 보정 경로 검토 전용 저장에 연동. Air 3 KMZ 검토 조건 유지, HOME AMSL 및 플랫폼 변경 시 검토 키 무효화, PX4 미검증 촬영 경로 차단, DEM·배터리·복귀 이격·원래 경로 일치 조건 적용. 기존 일반 임무 출력 및 전송 잠금 유지. RTL/LAND 및 FC 복귀 설정은 자동 삽입하지 않으며 저장 전 명시 경고 및 검토 전용 파일명 사용.
- 원격 커밋 소스에서 보정 초안 게이트 및 실제 변환기 원문 추출 후 독립 V8 합성 상태 시험 12/12 통과: QGC/WPL ATL 73.125m, 검토 파일명, 취소, 플랫폼 변경 후 차단, HOME 누락, PX4, 복귀 이격 0m, 원래 stale 잠금. UI 모의 환경이므로 실제 브라우저 다운로드, GCS 수락·FC·물리 비행 결과로 간주하지 않음.
- 다음: 실제 교차 브라우저 다운로드 및 회귀검증, 잔여 오류 해결. 07 미완료, 08 대기, 운영 배포 없음. 배너 및 타 페이지 변경 없음.

## 2026-12-04 — 대과제 07 ArduPilot 초안 연동 후속
- 병행 자동개발의 신규 HEAD 1f2316a794208adfde99ff0dffdd60d992181653 및 HTML blob 7c438c2eb46b7c90eaa64043f0db5f7a1b56fcfc 확인. QGC/MP 검토 전용 .plan/.waypoints 저장 기능 실제 반영 확인. 기존 출력/전송 제한 및 종료 RTL/LAND, FC 복귀 설정 미반영 경고 유지. 동일 기능 중복 수정하지 않음.
- 21a74a46f9e68ad8900f85cf253c810b107da6fc: Chromium/Firefox/WebKit × QGC/Mission Planner 6개 조합 실제 DEM 적용→검토→초안 저장→독립 JSON/WPL 파싱→HOME/ATL/좌표/사진 수/종료 명령 부재/기존 출력 잠금 검증 workflow 추가. 실행 결과 미확인, 실제 GCS 수락 및 물리 비행 미검증. 기존 Air 3 검증은 유지.
- 이전 200 WP 및 횡풍 신규 Actions는 조회 시 실행 미확정. 07 미완료, 08 대기. 운영 배포 없음.


## 2026-12-04 — 대과제 07 보정 임무 전체 수치 연동 검증
- 21a74a46f9e68ad8900f85cf253c810b107da6fc(실제 브라우저 QGC/MP), 1f2316a794208adfde99ff0dffdd60d992181653(기능), 58ee543db007e301fabf42724c5a0e1f1e5ea5e3(횡풍), 8cd21c4c763819eda88c5f8c4d3ae4c30b0675b7(200 WP)의 push Actions 재조회 모두 [] 반환. 실행/통과 미확정. 브라우저 시험 소스와 내장 ArduPilot Copter 프로파일 ID 일치 확인.
- 대체 독립 실행: HTML blob 7c438c2eb46b7c90eaa64043f0db5f7a1b56fcfc에서 실제 영역 경로 생성, FOV 촬영 폭/길이, 고도 검토·표본 재계산, 복귀/시간 검토, 초안 게이트 및 QGC/WPL 변환 함수를 추출해 하나의 V8 실행에서 연결. 합성 경사 DEM H=120+20000(lat−37.2)+10000(lon−127.1), 목표 AGL 60m, HFOV 60°, VFOV 40°, 횡/종 80/70%, 무풍, 속도 2m/s, HOME AMSL 123.456m, RTH ATL 100m. 15 WP, 15 출항 표본, 최소 출항 AGL 60.000m, 복귀 AGL 89.800m, 추정 186.687초/1080초 예산. 가변 ATL, 경로 유지, PLAN/WPL 좌표 고도 연결, 플랫폼 변경 무효화, 출력 잠금, 종료 명령 비자동삽입 등 11/11 통과. 합성 DEM 및 모의 UI/프로파일 환경이며 실제 브라우저·외부 DEM·GCS 수락·실비행 검증이 아님. 표본 한도 시험 환경 500, 본 사례에서는 영향 없음.
- 이번 회차 기능 및 기존 시험 소스 변경 없음. 다음: 실제 교차 브라우저 검증 결과 확보와 잔여 오류 수정. 07 미완료, 08 대기, 운영 배포 없음.


## 2026-12-04 — 대과제 07 자동시험 실행 환경 원인 분리
- 기준 branch ref 실제 조회 HEAD 5164f224b40c763263c0eb3bdb42add99e1ff58d. 신규 21a74a46f9e68ad8900f85cf253c810b107da6fc, 1f2316a794208adfde99ff0dffdd60d992181653, 58ee543db007e301fabf42724c5a0e1f1e5ea5e3, 8cd21c4c763819eda88c5f8c4d3ae4c30b0675b7 push Actions 모두 [] 반환. 대안 GET /actions/runs?branch=feature%2Ftsd-universal-mission-planner-mvp&per_page=15 실제 응답에서도 최신 실행은 47238647497/470/460/519 및 47238642646(success). 신규 실행 미확인. 기존 corrected-route-review.yml은 workflow ID 440290293 active, 신규 corrected-mav-download.yml 개별 조회 404 Not Found. 등록/실행 제한의 최종 원인은 미확정. 현재 연결 도구에는 workflow_dispatch 실행 기능 없음; 운영 브랜치 변경으로 해결하지 않음.
- 대체 로컬 실행: Node v22.16.0, Chromium 144.0.7559.96, Python Playwright 설치 확인. Git ls-remote는 Could not resolve host: github.com. 원격 HEAD HTML의 terrainRevalidationKey~exportCorrectedDraftMav 함수 원문 3555 JS code units FNV-1a 828ad58c 및 qgcPlan~missionPlannerWpl 원문 4811 units FNV-1a 59a1c920, 로컬 추출 사본 일치 확인. 합성 WP 2개 및 모의 UI/검토 상태를 구성한 다운로드 harness로 Chromium 실제 실행 시도. file:// 및 정상 로컬 HTTP 127.0.0.1 모두 Page.goto: net::ERR_BLOCKED_BY_ADMINISTRATOR. 브라우저 페이지 진입 전 차단으로 다운로드 시험 미실행, 제품 결함으로 단정하지 않음. 관리자 차단 우회 미실시. Firefox/WebKit 바이너리 미확보, 실행 미실시.
- 신규 기능 수정 없음. 기존 합성 독립시험 통과 이력 유지. 이번 회차는 실제 Actions 등록/실행 조회 및 별도 브라우저 실행 환경 검토로 제한 원인 분리. 다음: 허용된 원격 브라우저 시험 실행 수단 확보 및 잔여 종단검증. 07 미완료, 08 진입 보류, 운영 배포·타 페이지 변경 없음.


## 2026-12-04 10:39 KST — 대과제 07 등록된 워크플로 대체 실행 경로
- 이전 신규 corrected-mav-download.yml 조회 404, 신규 push 실행 목록 [] 및 로컬 Chromium 관리자 차단은 미해결. 별도 신규 워크플로 등록 대신 기존 active ID 440290293(corrected-route-review.yml)의 기존 push 경로를 이용하는 대안 선택. 운영 브랜치 및 제품 HTML 변경 없음.
- 174da4248d2c61bbd4746bb1fb4cbcd327c28fa9: 기존 등록 workflow에 신규 MAV 다운로드 검증 job을 그대로 추가. 기존 altitude-apply job 원문 보존 및 신규 job 원문 일치(이름만 mav-download로 변경)를 원격 커밋 재조회하여 2/2 확인. 기존 시험 삭제/완화 없음. Chromium/Firefox/WebKit × QGC/MP 6개 조합 그대로 유지. 독립 신규 workflow도 보존. https://github.com/LWHFPV/TSD-FPV/commit/174da4248d2c61bbd4746bb1fb4cbcd327c28fa9
- 해당 커밋 push Actions 조회 []: 실행 미확정. 실제 브라우저 시험 통과로 간주하지 않음. https://github.com/LWHFPV/TSD-FPV/actions/workflows/mission-planner-corrected-route-review.yml . 다음: 등록 workflow의 실행 여부 및 job 결과 확인, 실패 시 원인 수정. 07 미완료, 08 대기, 운영 배포 없음.


## 2026-12-04 11:36 KST — 대과제 07 실제 브라우저 실패 수정
- 등록 workflow 대체 실행 성공적으로 시작됨: https://github.com/LWHFPV/TSD-FPV/actions/runs/47245397787 결과 failure. 기존 altitude-apply job 144747272881 success, 신규 mav-download job 144747272522 failure. 실제 로그 https://github.com/LWHFPV/TSD-FPV/actions/runs/47245397787/job/144747272522 에서 Chromium QGC 15 WP, AGL 60.003m 적용 통과 후 Locator.fill: Timeout 30000ms exceeded, #rthHeight element is not visible. 나머지 다운로드 및 브라우저 조합 미실행.
- 원인: renderSystemFields()가 data-dji-setting 전체를 MAVLink에서 숨김. RTH 입력도 해당 속성으로 분류되어 검토용 복귀 고도를 사용자가 수정할 수 없음. 강제 fill/DOM 조작이나 시험 완화 대신 해당 필드만 별도 표시 조건으로 분리. e282df3f1548257f3e47688380c385432a4c3621: DJI 기존 표시 유지, MAVLink 검토용 복귀 ATL 표시 및 FC 미반영 명시, 기타 플랫폼 숨김. 실제 수정 함수의 모의 DOM 5개 플랫폼 독립 시험 5/5 통과. 실제 브라우저 재시험과 구별. 타 페이지 및 배너, 임무 출력 잠금 변경 없음.
- 5e0275f809daff21f97c2d5fa173a6c848dbe287: 등록 workflow 기존 두 job 및 6개 조합 보존, 실패 지점 앞에 실제 표시 및 FC 미반영 라벨 assertion 추가. 동일 조건 재시험 요청에 해당하는 push 완료. Actions 조회 {"workflow_runs":[{"id":47252992097,"name":"TSD Mapping corrected route review browser verification","status":"in_progress","conclusion":null,"run_number":4,"jobs_url":"https://api.github.com/repos/LWHFPV/TSD-FPV/actions/runs/47252992097/jobs","logs_url":"https://api.github.com/repos/LWHFPV/TSD-FPV/actions/runs/47252992097/logs","workflow_id":440290293}]}. 실제 결과 미확정이면 07 미완료 유지. 다음: 동일 브라우저 종단시험 결과 확인 및 잔여 실패 수정. 08 대기, 운영 배포 없음.


## 2026-12-04 11:54 KST — 대과제 07 수정 후 브라우저 종단검증
- Actions 47252992097의 mav-download 144773174321 및 altitude-apply 144773174695 completed/success 확인. 실제 mav-download 로그에서 Chromium/Firefox/WebKit × QGC ArduPilot/Mission Planner 6/6 CORRECTED_MAV_DOWNLOAD_PASS 확인. 각 15 WP, AGL 60.003m, HOME/ATL/촬영 수/종료 명령 부재/일반 출력 잠금 검증. RTH 입력 표시 및 복귀고도 재검토 assertion 포함. https://github.com/LWHFPV/TSD-FPV/actions/runs/47252992097
- 이전 RTH 입력 비표시 오류 수정 후 첫 교차 브라우저 종단검증 통과. 실제 GCS 수락, 물리 비행 및 FC 복귀 동작은 미검증. 동일 수정본 독립 재시험과 잔여 검증 확인 후 07 최종 판정. 08 대기. 제품 HTML/운영 브랜치 변경 및 배포 없음.


## 2026-12-04 11:56 KST — 대과제 07 동일 수정본 재시험
- HEAD 91a2af6a05a2d7d6608146c34a640c60998634c9, HTML blob 56c6e9f84e1e3cc6380858cc533e320d15092e1f 확인. 기존 47252992097 두 job success 재확인. 변경 후 회귀 Actions 47252971190(KMZ), 47252971240(횡풍), 47252971148(MVP), 47252971160(DEM 광선), 47252971251(고도) 모두 completed/success. 별도 200 WP MAVLink audit 47241072226 success 확인. 이전 횡풍 실행 47241435651 cancelled이며 신규 수정본 성공과 구별.
- 사용자 요구에 따른 수정 후 독립 재시험: 47252992097의 mav-download job 144773174321에 대해 GitHub rerun_workflow_job 성공 응답. 최신 attempt의 mav-download 144782533157 queued, altitude-apply 144782531003 completed/success. 신규 시험은 미확정이며 통과로 산정하지 않음. 변경 없는 나머지 성공 workflow는 반복하지 않음. https://github.com/LWHFPV/TSD-FPV/actions/runs/47252992097
- 다음: 두 번째 MAV 다운로드 시험 결과 확인 및 07 완료 조건 대조. 실제 GCS/FC 및 실비행 검증은 미실시. 이번 회차 제품 소스 변경 없음, 운영 배포 없음. 07 진행 중, 08 대기.


## 2026-12-04 — 대과제 07 두 번째 브라우저 회귀시험 결과
- Actions 47252992097 최신 attempt: mav-download 144782533157, altitude-apply 144782531003 모두 completed/success. 두 번째 실제 다운로드 로그에서 chromium/firefox/webkit 각각 qgc-ardupilot 및 mp-ardupilot CORRECTED_MAV_DOWNLOAD_PASS 6/6 확인. 두 회차 누적 12/12. 각 15 WP, 경로/직선 복귀 최소 표본 AGL 60.00m, 복귀 ATL 63.3m, 검토 2.56분, 출력 잠금 유지. 근거 https://github.com/LWHFPV/TSD-FPV/actions/runs/47252992097/job/144782533157 . 기존 RTH 입력 오류의 수정 후 재현 실패 없음.
- 기존 신규 workflow 등록 실패에 대한 등록 workflow 대안 성공, 기존 200 WP 및 횡풍 수정 후 성공 이력 유지. 실제 GCS 수락/FC/실비행은 미검증으로 남겨 둠. 검토 전용 파일과 운용 가능 파일을 구별. 새 오류 발견 시 기존 후보 보존 후 독립 검증 경로 적용, 시험 완화 및 안전 잠금 해제 금지.
- 이번 회차 제품 소스 변경 없음. 두 번째 브라우저 검증 완료. 다음: 대과제 07 전체 요구사항 대비 잔여 항목 최종 대조 후 08 튜토리얼. 운영 배포 없음.


## 2026-12-04 — 대과제 07 2차 검증 및 실지형 통합 완료 조건 대조
- 47252992097 두 번째 attempt: mav-download 144782533157 completed/success, 실제 로그 CORRECTED_MAV_DOWNLOAD_PASS Chromium/Firefox/WebKit × QGC/MP 6/6, 각 15 WP, 목표 AGL 60.003m, HOME/ATL/사진 수/종료 명령 부재/일반 출력 잠금. 기존 altitude-apply 144782531003 success. 복귀고도 입력 비표시 오류는 동일 조건 2회 통과 확인. 실제 GCS/FC 수락 및 비행 아님. https://github.com/LWHFPV/TSD-FPV/actions/runs/47252992097
- 완료 조건 대조: 47117345191 실제 WebGL/DEM/위성영상 카메라 로그 PC1440/모바일390, 피치 -90/-60, 방위 0/90, 수평 화각 60.012819/60.094701°, 63/63 표본·48셀, 재생/닫기 성공. 47159861473 GSD 독립 충돌 입력 시험 성공. 최신 47252971160 합성 평지 108 광선, 경사 ±0.2, 능선 first hit, 누락/취소 성공; 47252971251 고도 표본/능선 지면이하 및 제한 8건 성공. 47252971190 Chromium/Firefox/WebKit 회귀 성공, Chromium 실제 MapLibre WebGL2 합성 DEM 및 offscreen 픽셀 readback 확인. 서로 다른 시험의 범위 및 한계를 구분. DSM/실비행 미검증.
- 남은 신규 독립 대조: 기존 실지형 카메라 시험은 waypoint 고정 화각 기반이며 최신 grid GSD 변경→화각 변경→DEM 고도 적용→실제 WebGL 광학 시점 및 지도 촬영 표본 변화 전체를 한 시험에서 확인하지 않았음. b059df9a6b5ee4ef527e6a2201214642dd8235d8 기존 live-camera-optics 등록 workflow의 모든 기존 시험 원문 보존 후 PC/모바일 추가 통합 시나리오 저장. 제품 HTML/타 페이지 변경 없음. 신규 push Actions 조회 []로 실행/결과 미확정. 07 미완료 유지. 다음: 신규 통합 시험 결과 확인 및 실패 시 원인 수정·대안 검증, 사용자 점검용 HTML 제공. 08 대기, 운영 배포 없음.


## 2026-12-04 13:38 KST — 대과제 07 최종 실지형 통합시험 판정
- b059df9a6b5ee4ef527e6a2201214642dd8235d8 Actions 47261828583 / job 144802874379 completed/success. 실제 로그 LIVE_GRID_GSD_CAMERA_ALTITUDE_PASS 1440 및 390, 목표 AGL 60.001m, HFOV/VFOV 65/40°, 실측 렌더 HFOV 64.9900266/65.09957996°. 기존 실지형 카메라 선택/각도/재생/종료 시험도 통과. 실제 WebGL 및 DEM/위성영상 응답 사용. https://github.com/LWHFPV/TSD-FPV/actions/runs/47261828583/job/144802874379
- 검증 커밋과 현재 브랜치 HTML blob 동일 56c6e9f84e1e3cc6380858cc533e320d15092e1f. 기존 합성 광선/능선, GSD 충돌, 고도 검토, 교차 브라우저 출력 회귀 결과와 결합하여 07 소프트웨어 구현/종단시험 완료 판정. DSM 장애물, 실제 카메라 보정, GCS/FC 수락 및 실비행 미검증; 검토용 출력 잠금 유지. DEM 표본 근사 한계 유지. 제품 소스 변경 없음.
- 사용자 점검용 고정 커밋 HTML: https://github.com/LWHFPV/TSD-FPV/blob/b059df9a6b5ee4ef527e6a2201214642dd8235d8/tsd-universal-mission-planner.html ; 전체 자산 포함 소스 ZIP: https://github.com/LWHFPV/TSD-FPV/archive/b059df9a6b5ee4ef527e6a2201214642dd8235d8.zip . 압축 해제 후 저장소 루트에서 python -m http.server 8000 실행, http://localhost:8000/tsd-universal-mission-planner.html 접속. 외부 DEM/위성영상/MapLibre 연결 필요. 링크는 검증된 커밋의 소스이며 운영 배포 URL 아님. 다음 회차 08 튜토리얼 구현·검증. 배너 및 타 페이지 변경/운영 배포 없음.


## 2026-12-04 14:16 KST — 대과제 08 튜토리얼 독립 검증
- 07 완료 기록 a9149fe473131ac8100cb1ef6c2bf07ee8e86e20 확인. 병행 자동개발의 08 튜토리얼 c14dc40692f9afc25af59a47836b46bdba99ba3c가 먼저 저장되어 독립 구현 후보의 HTTP 409 충돌 발생. 최신 HEAD 재조회 후 기존 9단원 구현을 유지하고 중복 덮어쓰기하지 않음.
- 실제 원격 HTML blob f5b365cbe3abbd93d21f6e431e905f8cbcbb1f07의 JS 구문 검사 통과. courseLessons 및 mappingCourseTarget 원문을 독립 V8 실행 환경에서 평가: 9단원 각 요구 조작 미수행 차단/모의 정상 상태 허용 18/18, MP/DJI 저장 대상 분기 및 경로 변경 시 저장 증빙 무효화 3/3, 총 21/21. 모의 상태 시험이며 브라우저 교육 종단검증이 아님.
- 해당 커밋 push Actions 조회: DEM 광선 47272913761 및 MVP 47272913894 success; KMZ 47272913841 in_progress, 횡풍 47272915732 및 고도 47272914001 queued. 다음: 실제 9단원 전 과정 및 PC/모바일 고정 안내·강조·교육 상태 2회 검증. 08 진행 중. 제품 소스 추가 변경 및 운영 배포 없음.


## 2026-12-04 14:16 KST — 대과제 08 맵핑 튜토리얼 구현 착수
- 직전 HEAD a9149fe473131ac8100cb1ef6c2bf07ee8e86e20, 07 완료 기록 및 HTML blob 56c6e9f84e1e3cc6380858cc533e320d15092e1f 기준. main의 QGC tsd-qgc-mission-lab.html blob d831394a1e3207913d3f71b9442daf11074bbed0 읽기 전용 확인: L2611/2613 단계별 test, L9837–9872 동일 정렬/44px 버튼/글꼴, L9909–9912 흰 안내창 참고. QGC 및 공통 배너 변경 없음.
- c14dc40692f9afc25af59a47836b46bdba99ba3c: 맵핑 전용 진입 교육 섹션(파란 한 줄 제목, 동일 폭 3개 버튼, 번호 상자 9단원), 기존 도구는 하단 접근 가능하도록 보존, 별도 고정 크기 sticky 안내창, 위치 표시/이전/다음/재시작/종료, 종합실습/개별 단원/즉시 실습 모드. 임무 자동 초기화/주입 없음. 기존 경로 교체 및 고도 적용의 명시 확인 유지. 교육 단계는 실제 프로파일/광학/영역/경로/고도/카메라/시뮬레이션/복귀 검토/검토용 파일 저장 상태와 연결. 헤더 원문 동일 및 전체 JS 구문 컴파일 확인.
- ed7f1f9b3b72948c32ce38788625b2369be2db8e, 4f68315a2e57ef27f57efbd9f7548631c8a40d98: 클릭만으로 단계 이수 처리되는 위험을 제거하기 위해 실제 성공 지점의 area/route/preview/apply/review 증빙 및 상태 동시 검사. 교육 모드 모든 직접 전송 차단, 기존 일반 임무 출력 및 07 검토 잠금 우회 없음. 취소 시 임의 성공 처리 금지. 재시작은 교육 상태만 변경. 수정 후 전체 JS 구문 컴파일 통과. 브라우저 레이아웃 및 완료 판정 실제 결과는 미확정.
- 8cee3c629aabe09c475095275c0d15a0059b9b12: 신규 tutorial workflow 저장. Chromium PC/태블릿/모바일 9단원 전체(실제 WebGL, live DEM, 합성 영상), Firefox/WebKit 초기/DEM까지 및 모드/이전/취소/재시작/보존/다운로드 검사. 실제 FC/비행 아님. 기존 검증 삭제/완화 없음. 신규 실행 조회 [{"id":47273162860,"status":"in_progress","conclusion":null}]. 08 미완료. 다음: 실제 시험 실행 및 실패 수정, 전 과정/화면 및 기존 기능 회귀 확인. 운영 배포 없음.


## 2026-12-04 15:42 KST — 08 영역 지정 실패 분리검증
- HEAD 32b0f467267460a54f8c63d6ecf08e946f25c968. Actions 47273162860/job/144840432554 failure: Chromium 첫 과정, stdin line 103, Locator.click Timeout 30000ms, #finishAreaBtn disabled. https://github.com/LWHFPV/TSD-FPV/actions/runs/47273162860/job/144840432554 . 이후 단계 미실행.
- renderMappingStatus는 mappingArea.length<3이면 확정 잠금. Grid 두 점은 서로 다른 유효 좌표 필요. 기존 시험은 기존 WP 마커와 정확히 동일한 두 좌표 클릭: 마커 이벤트 가로채기 또는 sticky 안내창/지도 크기 불일치 가능성. 실제 원인 확정 전. 잠금 완화나 강제 클릭 대신 실제 포인터 클릭과 DOM hit target, Leaflet 좌표 및 anchor 개수/오차 독립 검사 추가. 기존 실패 후보 커밋 보존. 마커에서 벗어난 경계점으로 시험하고 지도 크기 재계산; 실제 사용자 마커 중첩 조건은 별도 재현 필요. 제품 소스 미변경. 다른 GIS 엔진은 DOM 이벤트 문제의 직접 대안이 아니므로 이번 회차 미실행.
- 시험 수정 272ba7fd3e63066451164d7fdb37868a382edaf0, 기존 확정/취소/전체 과정 검증 유지. 신규 실행 조회 [{"id":47283439695,"status":"in_progress","conclusion":null}] . 08 미완료, 다음: 포인터 진단 로그로 원인 확정 및 동일 마커 중첩 조건 재시험, 필요 시 제품 수정. 운영 배포 없음.


## 2026-12-04 16:35 KST — 대과제 08 영역 클릭 수정 및 1차 종단검증
- 기존 47283439695/job/144874302888 실패 로그: grid drawing true, anchors/area 모두 빈 상태. d1e737f4393bfc21038eb4696f833de12d119cee에서 영역 지정 중 기존 WP 마커의 interactive/keyboard/draggable 비활성 및 pointer-events none 적용. 영역 지정 이외 기존 마커 상호작용 유지.
- 수정본 Actions 47290099837/job/144896163894 실제 로그: TUTORIAL_ALL_NINE_PASS chromium 1440/768/390, TUTORIAL_NAV_DEM_PASS firefox 1440 및 webkit 390. 9단원 전체 3/3 화면, 다른 엔진 초기/DEM 2/2. live DEM 및 합성 위성영상 사용, FC·실기체 검증 아님. https://github.com/LWHFPV/TSD-FPV/actions/runs/47290099837 . 동 커밋 KMZ 47290099754, MVP 47290099781, 고도 47290099691, 횡풍 47290099806, DEM 광선 47290099836 모두 completed/success 확인.
- 동일 튜토리얼 job 144896163894 재실행 요청 success. 2차 실제 결과 미확인, 08 완료 판정 보류. 다음: 2차 로그 확인 및 Firefox/WebKit 잔여 단원 전 과정 검증. 제품 소스 추가 변경 없음, 운영 배포 없음.


## 2026-12-04 16:35 KST — 대과제 08 영역 클릭 원인 확정 및 동일 조건 재시험
- 이전 Actions 47283439695/job/144874302888 failure 실제 로그: AREA_POINTER_TARGET chromium 1440 0 {x:390,y:255} hit DIV class='wp-marker selected first', inside=True; AREA_POINTER_STATE anchors=[],area=[],drawing=True,mode=grid,zoom=17; AssertionError. 원인은 inset 좌표에서도 기존 WP 마커 hitbox가 영역 그리기용 포인터를 가로챈 것. https://github.com/LWHFPV/TSD-FPV/actions/runs/47283439695/job/144874302888
- 직전 실제 제품 수정 d1e737f4393bfc21038eb4696f833de12d119cee 확인: renderMap의 Leaflet 마커 interactive/keyboard/draggable을 !areaDrawing으로 제한하고 영역 그리기 중 마커 DOM pointerEvents='none'. 기존 선택/드래그 핸들러와 영역 확정 조건 보존. 지도/GIS 엔진 교체 대신 실제 이벤트 충돌 원인에 직접 대응. 해당 수정 후 기존 회귀 47290099691(고도),47290099806(횡풍),47290099836(DEM 광선),47290099781(MVP),47290099754(KMZ) 모두 completed/success 직접 조회. 튜토리얼 47290099837/job/144897486831 in_progress, 결과 미확정.
- b0e14fa20a462ef41129f6e84b8ee003dc94d5ca: 기존 등록 튜토리얼 workflow에 최초 실패 조건인 실제 WP 마커 중심 두 점의 포인터 입력 시험 추가. DOM hit 대상에서 마커 제외 여부, 각 anchor 좌표/개수, 확정 버튼 활성화, 기존 WP 데이터 유지, 확정 후 마커 상호작용 복원 확인. 기존 inset 및 9단원·취소·반복 진입 검증 보존(시험 삭제/완화 없음). 신규 push Actions 조회 []로 결과 미확정. 이번 회차 제품 소스 추가 수정 없음.
- 다음: 기존 및 신규 동일 조건 튜토리얼 시험 결과 확인, 이후 잔여 실패 수정과 9단원 종단검증. 08 미완료, 09 대기. 운영 배포·배너·타 페이지 변경 없음.


## 2026-12-04 — 대과제 08 동일 마커 조건 종단검증 및 브라우저 범위 확대
- 직전 HEAD 8ccd94cff81087fb401a5263ffa8ede785302234. b0e14fa20a462ef41129f6e84b8ee003dc94d5ca의 Actions 47290592424/job/144897775480 completed/success. 실제 로그 ORIGINAL_MARKER_OVERLAP_PASS Chromium 1440/768/390, Firefox 1440, WebKit 390 총 5/5. 기존 마커 중심 클릭에서 좌표/anchor 개수/영역 확정, WP 데이터 유지 및 마커 상호작용 복원 확인. 후속 inset 조건도 모두 통과. TUTORIAL_ALL_NINE_PASS Chromium 3/3 화면, TUTORIAL_NAV_DEM_PASS Firefox/WebKit 2/2. 기존 실패 원인 수정 후 동일 조건 통과 확인. https://github.com/LWHFPV/TSD-FPV/actions/runs/47290592424/job/144897775480
- 36e779a4b3d965f0d2b2911cf300e8742b9d1d3a: 이전 Firefox/WebKit의 5단원 이후 미실행 분기를 제거하고 기존 Chromium 전체 9단원 시험을 세 브라우저에 동일 적용. 기존 포인터/취소/재진입 검증 유지, 시험 완화 없음. Actions 47291523486 queued, 결과 미확정. 기존 47290099837 2차 job 144897486831 in_progress. 실제 WebGL 지원 여부는 실행 결과로만 판정하며 합성 위성영상/live DEM과 물리 비행 구별. https://github.com/LWHFPV/TSD-FPV/actions/runs/47291523486
- 제품 HTML 수정 없음. 08 미완료: Firefox/WebKit 잔여 4단원 실제 검증 필요. 다음: 전체 엔진 시험 확인 및 실패 시 원인별 대안 수정/재검증. 09 대기, 운영 배포 및 타 페이지 변경 없음.


## 2026-12-04 17:36 KST — 대과제 08 교차 엔진 초기화 실패 대안
- 확대 Actions 47291523486/job/144900825040 실제 로그: Chromium 1440/768/390 전체 9단원 통과, Firefox 1440 기존 영역 오류 재현 통과 및 DEM 이후 6단원 카메라 커버 '3D 엔진 초기화 실패'로 90초 assertion 실패. WebKit은 순차 실행 중단으로 미실행. 별도 재시험 47290099837/job/144897486831 cancelled. 초기화 예외의 세부 원인 미확정. https://github.com/LWHFPV/TSD-FPV/actions/runs/47291523486/job/144900825040
- 472ced11508856470465f4c7d1498550bbab4078: 동일 전체 9단원 및 원래 마커 조건 검사를 5개 독립 matrix job으로 분리, fail-fast false. CI Mesa software GL 및 Firefox WebGL2/software WebRender 설정 적용, 실제 WebGL2 context/renderer와 실패 시 화면 오류 원문 출력. 기존 통과 조건 유지, 미지원 시 실패를 숨기지 않음. 제품 HTML/안전 잠금 수정 없음. push Actions 조회 [{"id":47299083291,"status":"queued","conclusion":null}]. 다음: 독립 엔진 결과 확인 및 원인별 대안 적용. 08 미완료, 09 대기, 운영 배포 없음.


## 2026-12-04 17:36 KST — 대과제 08 Firefox 3D 초기화 실패 분리
- Actions 47291523486/job/144900825040 failure 실제 로그: Chromium 1440/768/390 TUTORIAL_ALL_NINE_PASS 3/3 및 Firefox 1440 ORIGINAL_MARKER_OVERLAP_PASS. Firefox 6단원 stdin L151, #virtualCameraCover 90000ms 후 visible, '3D 카메라 엔진 초기화 중'→'3D 엔진 초기화 실패'. AssertionError: Locator expected to be hidden. WebKit 이후 전체 시험은 선행 실패 때문에 미실행. https://github.com/LWHFPV/TSD-FPV/actions/runs/47291523486/job/144900825040 . 이전 별도 재실행 47290099837/job/144897486831 cancelled(실패/통과와 구별).
- openVirtualCamera() 원문 확인: MapLibre 초기화 catch가 해당 cover 및 e.message를 표시. 이전 로그에는 e.message 미수집으로 GPU/WebGL2 미지원인지 제품 오류인지 확정 불가. 제품 광학 계산 변경 또는 판정 완화 대신 실행 환경 분리 및 원인 진단을 선택. Chromium SwiftShader 유지, Firefox/WebKit은 Mesa 소프트웨어 환경에서 실제 WebGL2 확인. 필요 시 다음 대안은 Xvfb headed Mesa 실행 및 콘솔/정확한 오류 비교. QGIS/Cesium 등은 현 MapLibre 초기화 원인 분리 전에는 교체하지 않음.
- 병행 작업 중 workflow 갱신 시 HTTP 409(source bc01f8c1... 불일치) 발생. 최신 HEAD 472ced11508856470465f4c7d1498550bbab4078 재조회: 기존 5개 엔진/화면 조합을 fail-fast:false matrix 분리, LIBGL_ALWAYS_SOFTWARE=1, Firefox WebGL 소프트웨어 환경 옵션, 실제 WebGL2 capability/renderer 및 실패 시 cover/status 원인 로그 추가 저장 확인. 동일 시험 원문 보존, 중복 갱신 미실시. 신규 Actions 47299083291 queued 확인. https://github.com/LWHFPV/TSD-FPV/actions/runs/47299083291
- 08 오류 해결 진행 중: Firefox 초기화 실패 원인 확정 전, WebKit 잔여 시험 미확정. 다음: 독립 job 로그 확인 및 필요한 환경/제품 수정 후 동일 검증. 제품 HTML 및 운영 브랜치 추가 변경 없음, 09 진입/배포 금지.


## 2026-12-04 17:41 KST — 대과제 08 GPU 환경 및 렌더 대기 분리
- Actions 47299083291: Chromium 3/3 전체 9단원 성공. Firefox job 144925798932 실패: 독립 canvas WebGL2 false, MapLibre 'FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS / Failed to initialize WebGL'. 환경 GL 드라이버 문제 확인. WebKit job 144925798532 실패: WebGL2 true, renderer Apple GPU, 카메라 pose ATL/AGL 60m, pitch -60°, bearing 90°, FOV 69.631773×55.090572° 계산 성공이나 '위성영상/3D 지형 렌더 대기' 90초 지속. 원인 미확정. 두 엔진 WP 중첩 시험 통과, 6단원 이후 미실행. https://github.com/LWHFPV/TSD-FPV/actions/runs/47299083291
- 대안 87438f5b57d47dd57ca1413a9d79b094d20557a1: Xvfb GLX 24bit headed Firefox/WebKit 및 기존 Mesa software 옵션 적용, Chromium SwiftShader 유지. WebKit의 loaded/areTilesLoaded/isMoving/isStyleLoaded 및 pose/render key, GPU 콘솔과 DEM/영상 요청 실패 진단 추가. 기존 90초 렌더 완료 및 모든 9단원 판정 보존. 제품 소스 변경 없음. 신규 Actions 조회 [{"id":47299735926,"status":"in_progress","conclusion":null}]. 대안 실행 결과 미확정. GIS 엔진 교체는 GL 환경과 idle/타일 상태 분리 이후 판단.
- 08 미완료, 다음: headed GL 결과 및 WebKit 렌더 대기 원인 확인·수정·동일 조건 시험. 09 및 운영 배포 금지.


## 2026-12-04 — 대과제 08 WebKit 렌더 경로 분리시험
- 최신 HTML blob 7d87da5b153ab61b93f5b38679c97d3ca38935e1의 setVirtualCameraCover/updateVirtualCamera 확인. 불투명 cover와 함께 지도 DOM visibility:hidden을 적용하며 idle 이벤트에서만 완료 처리. 숨김에 따른 WebKit compositor/render 대기 가능성을 가설로 설정(원인 확정 아님).
- a9a88ad76b3682187af1c7ab762f2918cb6c5cea: 기존 5개 matrix와 별도 WebKit 비교군 추가. 테스트 HTTP 응답 사본에서 지도 visibility만 visible로 유지, 불투명 cover 및 idle/DEM/9단원 판정은 원문 유지. 비교군 통과는 TUTORIAL_DIAGNOSTIC_ALL_NINE_PASS로 별도 기록, 제품 통과와 구별. 제품 HTML 변경 없음. 신규 Actions 47299880560 queued. 기존 headed 47299735926 Chromium 768 success, 나머지 4개 in_progress 확인. 다음: Firefox/WebKit 원인 비교 결과로 필요한 수정만 적용하고 실제 종단검증. 08 미완료, 09 및 운영 배포 금지.


## 2026-12-04 — 대과제 08 렌더 완료 이벤트 독립 원인 분리
- 최신 HEAD 9d319bf34d37feb0e1906a6568b0b9a9f08453b4 및 47299083291 실패 원문 재조회: Firefox 144925798932 WebGL2 false, FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS; WebKit 144925798532 WebGL2 true, Apple GPU, 정상 pose 계산 후 '위성영상/3D 지형 렌더 대기' 90초 지속. Chromium 3/3 success. 신규 Xvfb/GLX headed 대안 47299735926의 5개 matrix job 모두 in_progress 조회. 동일 실행 중복 요청하지 않음.
- 실제 현재 HTML의 updateVirtualCamera 함수 원문을 V8에서 추출하여 독립 이벤트 상태 모의시험 5/5: 정상 idle에서만 cover 해제, idle 미수신/이전 key/렌더 오류/닫힌 epoch에서는 cover 유지. 특히 loaded/areTilesLoaded/isStyleLoaded true, isMoving false 모의 조건에서도 idle 부재 시 대기 지속 확인. 현 구현이 idle 단일 이벤트에 의존한다는 사실 확인; 실제 WebKit 원인(타일 로딩 미완료인지 이벤트 미발행인지)은 아직 미확정. 실제 WebGL/브라우저 시험으로 간주하지 않음.
- 비교 대안: 실제 렌더 이벤트와 로딩 완료/현재 pose/오류 없음 조건을 함께 검증하는 완료 감시, 또는 기존 idle 경로 유지 및 명시적인 실패/재시도 처리. 단순 시간 경과나 모의 상태로 cover를 제거하는 방식은 배제. 실제 headed WebKit 상태/네트워크 로그 확보 전 제품 변경 보류. Firefox는 우선 GL 환경 대안 시험 결과 확인. 08 미완료, 09 진입 금지. 운영 배포 및 타 페이지 변경 없음.


## 2026-12-04 18:32 KST — 대과제 08 Firefox 해결, WebKit 타일 로딩 분리
- 47299735926: Chromium 3/3 및 Firefox 1440 전체 9단원 성공. Firefox headed Xvfb/GLX llvmpipe WebGL2 true, 이전 드라이버 오류 해결(검증 환경). WebKit job 144927988703 실패: loaded=false, tilesLoaded=false, styleLoaded=false, moving=false, ready=true, error=false. idle 누락만으로 설명 불가. https://github.com/LWHFPV/TSD-FPV/actions/runs/47299735926
- 47299880560: Chromium/Firefox 4/4 성공, WebKit baseline 및 visible-map 비교군 모두 동일 타일 미완료 실패. visibility 가설 기각. https://github.com/LWHFPV/TSD-FPV/actions/runs/47299880560 . 실제 영상 대신 테스트 PNG route.fulfill을 쓰는 기존 조건과 실제 영상 HTTP 경로를 비교하기 위해 ffa91a7d376d9698f547a1ab763a2f7c59357740에 native-imagery 독립 비교군 및 HTTP 오류 진단 추가. 기존 시험과 완료 조건 보존. 신규 실행 조회 [{"id":47307610040,"status":"in_progress"}]. 외부 영상 접근 실패 가능, 비교군 결과 미확정. 제품 소스 수정 없음. 다음: WebKit 실제 타일 경로 비교 결과로 원인 확정 및 수정. 08 미완료, 09/배포 금지.


## 2026-12-04 19:18 KST — 대과제 08 WebKit 워커 실행 경로 비교
- Actions 47307610040 completed: Chromium 3/3 + Firefox 1/1 success. WebKit baseline 144954501240, visible-map 144954501140, native-imagery 144954501351 모두 failure. 실제 로그 WebGL2 true, pose 정상, ready=true/error=false, loaded/tilesLoaded/styleLoaded=false, moving=false. 실제 영상 전송 경로 변경만으로 해결되지 않음. https://github.com/LWHFPV/TSD-FPV/actions/runs/47307610040
- 1eadab16f5d5d803667820ceface599d19b08858: 동일 MapLibre 5.6.2 CSP 배포 파일과 독립 same-origin worker URL을 사용하는 WebKit 비교군 추가. 기존 7개 matrix 조합 및 9단원 완료 조건 유지. render/idle/sourcedata/sourcedataloading/error 이벤트 횟수 및 소스별 상태 진단 추가. 워커 실행/타일 생명주기 문제 가설을 시험하며 해결 확정 아님. 비교군 HTML은 시험 HTTP 응답에만 적용, 실제 제품 HTML과 안전 게이트 변경 없음. 신규 push Actions 조회 [{"id":47314752434,"status":"in_progress","conclusion":null}]. 08 미완료, 09 대기, 운영 배포 없음.


## 2026-12-04 — 대과제 08 WebKit 독립 워커 해결 경로 확보
- Actions 47314752434/job/144978812406 completed/success. 실제 로그 ORIGINAL_MARKER_OVERLAP_PASS webkit 390, WebGL2 true, TUTORIAL_DIAGNOSTIC_ALL_NINE_PASS webkit 390 same-origin-csp-worker. 동일 MapLibre 5.6.2 CSP 배포 + 같은 출처의 독립 worker 파일로 6단원 렌더 대기 및 7~9단원까지 통과. 시험 응답에만 적용한 비교군이며 제품 소스 통과로 간주하지 않음. Chromium 3/3 및 Firefox도 동일 run success 조회. https://github.com/LWHFPV/TSD-FPV/actions/runs/47314752434/job/144978812406
- 병행 최신 HEAD 601832817c09ed961d41f479e92ad532887a3a66: 공식 npm 5.6.2 CSP 메인/worker/CSS, 라이선스, SHA-256 및 패키지 integrity 증빙을 맵핑 전용 feature branch에만 보관하는 workflow 확인. 현재 vendor Actions 47315240110 queued, 실제 자산 저장 미확정. 별도 native HTTP 비교 47315078798 in_progress. 중복 vendor 작업이나 검증 전 제품 loader 변경을 하지 않음. 다음: 실제 파일/해시 확인 후 같은 출처 loader 제품 반영, 전체 엔진 종단 및 기존 기능 회귀검증 2회. 08 미완료, 09 대기, 운영 배포 없음.

- 추가 직접 로그 대조: 47314752434/job/144978812299 원본 WebKit failure, render 20 / sourcedataloading 20 / sourcedata 21 / idle 0, DEM source idle true, imagery 일부만 loaded true. 144978812441 visible-map failure. CSP 비교군 144978812406는 same-origin worker HTTP 200 두 요청 및 전체 단원 통과. Blob worker 단독 원인인지 CDN 경로 복합 문제인지는 확정하지 않음. 별도 native-http-raster 진단 8fba6a8b38fa6e3e011fb6b44e6dfd3be3e7f235는 실제 upstream DEM 바이트와 합성 영상 타일을 로컬 HTTP로 제공하고 문서 외 Playwright interception을 제외하여 전달 경로를 분리; 비교군일 뿐 제품 정상 판정 아님. 기존 테스트 삭제·완화 없음. 현재 기록 갱신 시 병행 저장에 따른 HTTP 409 발생하여 최신 로그 보존 후 추가함.


## 2026-12-04 — 대과제 08 공식 CSP 자산 저장 충돌 해결
- 47315240110/job/144980476037 completed/failure. npm 5.6.2 배포 패키지 sha512 및 BSD-3-Clause 확인, MAPLIBRE_VENDOR_INTEGRITY_PASS 실제 로그. 메인 SHA256 c36bad236222122f0a8564406955d5876db4ab1011c82f7da80d51028d731a70, worker ce6b0e8a27a1041a43116ad58f1e9755188b04de3e663e93144e7f596b9c79a8, CSS 43c1d886b5fdf0aac4e7135bd6f84b823d9f48283a648012665f9be52c01389f, LICENSE ee5fc05a0677eaf69601d2c7db0d9ecd6cc27c3abc1d0733bc9ed34707cf8ef2. 로컬 runner commit e964c0b 생성 후 git push rejected (fetch first), 원격 동시 변경으로 non-fast-forward. 원격 자산 저장 실패이며 제품 반영 미실행. https://github.com/LWHFPV/TSD-FPV/actions/runs/47315240110/job/144980476037
- 1f89cd0099f25a562fb2bd9b56c82875beb2f0c3: 동일 공식 자산 검사 및 파일 목록 제한 유지, 최신 feature ref fetch/rebase 후 자산 sha256 재검증, non-force push 최대 5회. 충돌 발생 시 abort, 기존 커밋 보존. 신규 Actions 47316714565 queued 조회. 실제 원격 저장 미확정. https://github.com/LWHFPV/TSD-FPV/actions/runs/47316714565
- 별도 WebKit native-http-raster 47315078798/job/144979919504 completed/success 실제 로그: ORIGINAL_MARKER_OVERLAP_PASS, WebGL2 true, NATIVE_TILE_OK DEM 3건/imagery 15건, TUTORIAL_DIAGNOSTIC_ALL_NINE_PASS. CSP worker 및 실제 HTTP 타일 전달 대안에서도 전체 단원 통과. 실 DEM 바이트, 합성 영상, 실제 WebGL 사용; 제품 원본/실비행 결과 아님. https://github.com/LWHFPV/TSD-FPV/actions/runs/47315078798/job/144979919504
- 08 미완료. 다음: 공식 자산의 실제 원격 저장 확인 및 제품 로더 반영, 같은 조건 재시험. 원본 HTML 추가 변경 없음, 운영 배포 및 09 진입 금지.


## 2026-12-04 — 대과제 08 제품 CSP 로더 회귀 오류 수정
- 공식 자산 저장 Actions 47316714565/job/144985525350 completed/success, 원격 vendor commit 7f5084ad6b22378451c527523842cdfbb2270bf4 및 assets/maplibre-5.6.2/SOURCE.json (5.6.2, BSD-3-Clause, SHA256 증빙) 확인. 병행 제품 반영 7ae0bc2d1263847e7d2ec8c503bfbbf04f88502b 확인. https://github.com/LWHFPV/TSD-FPV/actions/runs/47316714565
- 이전 WebKit 실패 47307610040 3/3 및 Chromium/Firefox 4/4 통과. 동일 출처 CSP 워커 비교군 47314752434/job/144978812406 전체 단원 통과는 기존 로그에서 확인; 제품 자체의 WebKit 통과 아직 미확정. 제품 반영 직후 독립 DEM 광선 47317017567/job/144986544309, 고도 47317017762/job/144986545407, MVP 47317017698/job/144986545229 모두 TypeError: Invalid URL (ERR_INVALID_URL, input './assets/maplibre-5.6.2/') 실제 로그 확인. Node VM 문서 모의 객체에는 baseURI가 없고 제품 스크립트 최상위 URL 생성이 브라우저 이외 계산 시험 진입을 차단. 세 시험은 실제 계산 미실행/실패로 기록.
- 1f8e89fddf15312d461634bad2565658b7d81e59: 제품 HTML에서 절대 자산 URL 계산을 loadTerrainLibrary 내부로 옮겨 실제 브라우저에서만 실행, 초기화 promise 재사용 및 동일 출처 CSP worker 설정 보존. 사전 존재 global에 의한 worker 설정 생략 경로 제거. DEM·GSD·촬영·내보내기·튜토리얼 통과 조건 변경 없음. 신규 Actions 47317191225(광선), 47317191240(고도), 47317191352(MVP), 47317191292(횡풍), 47317191290(KMZ), 47317191258(튜토리얼) queued/in_progress 조회. https://github.com/LWHFPV/TSD-FPV/commit/1f8e89fddf15312d461634bad2565658b7d81e59
- 3704732a0cf517e409c95d7bf3311d70e3e0b33e: 기존 same-origin-csp-worker 비교군의 원래 CDN 문자열 치환을 제품의 로컬 자산 경로에 맞춰 갱신. 독립 npm 배포 자산 복사 및 별도 same-origin URL 시험 유지; 기존 matrix, 모든 9단원, 타일 로딩 완료 판정 유지. 신규 push run 조회 [] (미확정). https://github.com/LWHFPV/TSD-FPV/commit/3704732a0cf517e409c95d7bf3311d70e3e0b33e
- 08 오류 해결 진행 중. 다음: 최신 제품 및 수정된 시험 workflow의 동일 조건 WebKit 전체 단원, 영향 회귀 결과 확인; 오류 시 계속 08. 실제 기체/물리 실측 미실시. 운영 배포, 09 진입, 공통 배너 및 타 페이지 변경 없음.


## 2026-12-04 — 대과제 08 CSP 제품 반영 및 초기화 회귀 수정
- vendor 47316714565/job/144985525350 completed/success. 실제 MAPLIBRE_VENDOR_INTEGRITY_PASS, MAPLIBRE_POST_REBASE_INTEGRITY_PASS, MAPLIBRE_VENDOR_REMOTE_PASS 7f5084ad6b22378451c527523842cdfbb2270bf4 확인. 해당 커밋 5개 공식 자산 및 원격 SOURCE.json(BSD-3-Clause, pinned 5.6.2, 기존 SHA256 일치) 확인. 원격 저장 충돌 해결. https://github.com/LWHFPV/TSD-FPV/actions/runs/47316714565
- 병행 제품 반영 7ae0bc2d1263847e7d2ec8c503bfbbf04f88502b: MapLibre 동일 버전 CSP 메인/CSS/worker 로컬 자산 사용, 광학/DEM/임무/안전 게이트 변경 없음. 신규 회귀 47317017762/job/144986545407(고도),47317017698/job/144986545229(MVP),47317017567/job/144986544309(광선) 모두 TypeError: Invalid URL. Node VM에서 document.baseURI가 없는 상태에 최상위 new URL('./assets/maplibre-5.6.2/',document.baseURI)가 평가됨. 수치 시험 자체는 해당 오류 뒤 미실행. https://github.com/LWHFPV/TSD-FPV/actions/runs/47317017762/job/144986545407
- 5e7dc6bad4c6c7f95a498bdf4567b54cdc1dd463: 최상위 경로를 상대 문자열로 유지하고 실제 CSP worker 초기화 시점에만 절대 URL 계산. 기존 동일 출처 조건 및 파일 버전 유지, JS 구문 컴파일 통과. 수정 후 동일 고도 47317227352 및 광선 47317227374 completed/success 직접 확인. MVP 47317227459, KMZ 47317227384, 횡풍 47317227389, 튜토리얼 47317227439 queued 조회. 기존 시험 삭제/완화 없음.
- 병행 CSP 진단 workflow 변경 확인 후 bcd0af2f731c9055912075aa0c21826bc037f2cc: 독립 CSP 비교군의 정확한 문자열 교체 anchor를 새 상대 경로 선언으로 수정. 기존 8개 조합 및 완료 조건 보존. 47317283053 queued. 구버전 제품 튜토리얼 47317017592 일부 통과이나 최신 제품 전체 검증으로 간주하지 않음. https://github.com/LWHFPV/TSD-FPV/actions/runs/47317283053
- 08 미완료: 최신 제품 전체 브라우저 종단 및 나머지 회귀 결과 미확정. 다음: 동일 조건 전 과정 및 잔여 오류 검증. 09 진입 및 운영 배포 금지, 공통 배너/타 페이지 변경 없음.


## 2026-12-04 — 맵핑 결과 승계 및 대과제 08 잔여 회귀 집중
- 사용자 지시: 병행 TSD 3과제 자동진행에서 GitHub에 저장된 맵핑 결과 승계, 중복 개발 없이 마무리. 같은 feature 브랜치 제품 HTML blob 0e70cd23cfc1ecf941b8577002512caeeff3557d를 5e7dc6bad4c6c7f95a498bdf4567b54cdc1dd463과 대조하여 동일 확인. 타 대화방의 미저장 결과 및 자동진행 설정은 확인/변경하지 않음.
- 47317227439의 제품 기본 5개 조합 모두 성공, 비교군 1개는 이전 치환 anchor 오류. 수정된 47317283053 전체 8/8 성공. 동일 제품 WebKit baseline 실제 job 144987257644 및 144987447332 모두 ORIGINAL_MARKER_OVERLAP_PASS 및 TUTORIAL_ALL_NINE_PASS. 기본 5개 조합 × 2회 통과. DEM 고도 47317227352, 광선 47317227374, MVP 47317227459, 횡풍 47317227389 성공 확인. 08 튜토리얼 자체 검증 통과, 전체 회귀 완료 판정은 보류. https://github.com/LWHFPV/TSD-FPV/actions/runs/47317283053
- 잔여 KMZ 통합시험 47317227384 세 엔진 실패 로그 및 tests/mission-planner-browser.py 원문 대조: 이전 CDN 차단 조건이 신규 same-origin CSP loader를 차단하지 못하고, 초기 주입 모의 maplibregl이 실제 로더에 덮어써짐. 6aa06f6737823a1526ec07b390ecfb7e50f3b02e에서 실제 CSP 파일 차단, 로더를 통해 공급되는 별도 모의 adapter, worker URL 확인, 실제 저장된 CSP 자산 해시 및 HTTP 수신 검사로 갱신. 기존 오류/2D 보존/실제 WebGL 및 KMZ 검증 조건 유지. 제품 HTML 변경 없음. 47320300313 세 브라우저 in_progress 확인. https://github.com/LWHFPV/TSD-FPV/actions/runs/47320300313
- 다음: 수정된 잔여 통합시험 결과 및 동일 조건 재검증 확인 후 08 종료, 09 최종 통합검증. 운영 배포 금지. 실제 조종기 수락 및 실비행은 교육용 검증과 분리.


## 2026-12-04 20:49 KST — 대과제 08 잔여 시험 스크립트 오류 수정
- 47320300313의 Chromium 144997772224, WebKit 144997772717, Firefox 144997772745 실제 로그에서 각각 120 WP/358 actions KMZ 실제 다운로드·CRC·DEFLATE 및 압축 누락 차단 성공. 이후 line 226의 증빙 SHA256 기록에서 UnboundLocalError: hashlib 발생, 나머지 종단시험 미실행. 6aa06f6737823a1526ec07b390ecfb7e50f3b02e에서 추가한 함수 내부 import hashlib가 기존 전역 import를 가린 시험 코드 오류. 제품 기능 오류로 판정하지 않음. https://github.com/LWHFPV/TSD-FPV/actions/runs/47320300313
- d9e2a58d510725132952feb08bc23d4ba05ad70e: 중복 함수 내부 import만 제거, 전역 hashlib 사용 복원. 기존 증빙·검사 및 CSP 파일 검증 유지. 제품 HTML 변경 없음. 신규 push 조회 [{"id":47328691969,"status":"queued","conclusion":null}]. 08 완료 판정은 잔여 전체 시험 통과 후. 09/운영 배포 대기.


## 2026-12-04 — 대과제 08 수정 후 잔여 종단 결과 확인
- d9e2a58d510725132952feb08bc23d4ba05ad70e의 Actions 47328691969/job/145026429947 Firefox completed/success 및 실제 PASS 로그 63행 확인. 모의 3D adapter, 2D 보존, GSD/AGL, 경로 재생, 촬영 영역 및 DEM 누락 차단까지 시험 완료. 실제 WebGL/실지형 검증은 별도 튜토리얼 통과 이력과 구분. https://github.com/LWHFPV/TSD-FPV/actions/runs/47328691969/job/145026429947
- 최신 job 조회 [{"id":145026429947,"name":"browser (firefox)","status":"completed","conclusion":"success"},{"id":145026430292,"name":"browser (chromium)","status":"in_progress","conclusion":null},{"id":145026430383,"name":"browser (webkit)","status":"in_progress","conclusion":null}]. 미종료 시험은 중복 실행하거나 취소하지 않음. 제품 HTML 및 시험 코드 추가 변경 없음. 완료 후 동일 조건 2차 확인 및 09 진입 여부 판정. 운영 배포 없음.


## 2026-12-04 — 대과제 08 완료 판정 / 09 진입
- Actions 47328691969 1차 Chromium 145026430292, Firefox 145026429947, WebKit 145026430383, evidence 145028165600 모두 completed/success. 2차 Chromium 145060852141, WebKit 145060855368, Firefox 145060900747, evidence 145061899209 모두 completed/success 직접 조회. 기존 튜토리얼 기본 5개 조합 2회 및 고도/광선/MVP/횡풍 통과 기록과 합산하여 08 완료. https://github.com/LWHFPV/TSD-FPV/actions/runs/47328691969
- 09 최종 통합검증 진입: main 대비 선별 통합 대상 및 공통 배너/링크 확인, 타 기능 및 운영 배포 금지 유지. 실제 조종기/실비행 별도. 이번 기록 변경 외 제품 변경 없음.


## 2026-12-04 — 대과제 09 1차 정적 통합점검
- 제품 HTML blob 0e70cd23cfc1ecf941b8577002512caeeff3557d 유지. main 대비 feature 383 ahead / 190 behind, diverged. 전체 병합 금지. main의 공통 CSS f2afa67a89af2cf8d0c4d9b62f3bacf74f09ec81, Leaflet CSS/JS 및 배너 대상 index/education/simulator/drone-design/flight-safety/contact 파일 존재 확인, simulator #technology 존재. 정적 링크 대상 확인이며 브라우저 클릭 성공을 의미하지 않음.
- 제품 header data-tsd-common 구조, 기본 6개 href 확인. 비행안전정보는 단일 링크로 하위 메뉴 없음. main index/simulator 소스에 tsd-universal-mission-planner 경로 또는 '공간정보 맵핑' 문자열 미발견. 통합 진입 링크 등록 및 최신 공통 배너 기준 대조 필요. MapLibre 로컬 자산과 profile/evidence JSON을 맵핑 배포 후보에 포함. 운영본 및 제품 수정 없음. 다음: 맵핑 전용 통합 후보에서 링크/배너/브라우저 검증; 공통 배너 병행 작업과 충돌 금지. 09 진행 중, 운영 배포 금지.
