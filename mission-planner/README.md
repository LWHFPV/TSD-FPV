# TSD Universal Mission Planner — MVP 0.1.0

TSD 기존 색상·타이포그래피·헤더 규격(tsd-aero-common.css)을 사용한 독립형 실제 임무 설계 페이지입니다. 기존 QGC 교육 시뮬레이터 및 EO/IR 페이지는 수정하지 않습니다.

## 포함된 기능

- Leaflet 기반 일반지도 / 위성지도 전환
- 지도 클릭으로 웨이포인트 추가, 마커 드래그 이동, 지점 순서 변경·삭제
- 지점별 명령, 상대고도, 속도, 기수 방향, 정지 시간, 사진 촬영 액션 설정
- 직선 / 곡선 경로 모드: DJI WPML의 연속 곡률 경로 및 ArduPilot Copter spline waypoint 변환
- 곡선 지도 미리보기는 Catmull-Rom 보간으로 표시하며 실제 비행 경로의 실증과는 별도
- TSD 프로젝트 JSON 저장·불러오기
- GeoJSON / KML 경로 내보내기
- QGroundControl .plan 파일 생성(PX4 / ArduPilot)
- ArduPilot Copter 곡선 경로는 `MAV_CMD_NAV_SPLINE_WAYPOINT (82)`로 변환하며, ArduPilot Copter 웨이포인트 사진 액션은 `MAV_CMD_DO_DIGICAM_CONTROL (203)` 단발 촬영 명령으로 변환합니다. 실제 카메라 하드웨어·펌웨어 설정 검증은 별도입니다.
- DJI Fly용 KMZ 초안 생성
- 공식 WPML enum과 payload enum이 등록된 일부 Enterprise 기체의 KMZ 초안 생성
- TSD Device Bridge 상태 확인 및 DJI Fly 임무 KMZ 전송 인터페이스

## 실행

GitHub Pages 배포 전에는 로컬 HTTP 서버 또는 기존 TSD Pages에서 실행합니다. file:// 직접 열기는 프로파일 JSON 및 지도 요청이 제한될 수 있습니다.

## 조종기 직접 연결 — 현재 MVP 범위

**현재 검증판(브리지 0.2.2)은 조회 전용입니다.** 웹 UI, Python HTTP 서버 및 PowerShell 보조 프로그램에서 실제 파일 쓰기를 차단합니다. 아래의 교체 절차는 향후 승인된 전송 기능의 요구사항이며, 현재 실행 가능한 절차가 아닙니다. 조종기 인식 검증과 파일 교체·비행 검증은 별개입니다.

현재 tools/tsd-device-bridge.py는 **Windows MTP를 우선 사용하고, ADB는 보조 경로로 사용**합니다. MTP는 Windows Shell COM을 통해 USB 파일 전송 장치를 탐색합니다. Python 3.10 이상과 Windows PowerShell이 필요합니다.

1. Windows 10/11 PC에 Python 3.10 이상이 설치되어 있고 Windows PowerShell을 사용할 수 있어야 합니다.
2. 조종기 화면 잠금을 해제하고 USB 연결 알림에서 파일 전송(MTP) 모드를 선택합니다.
3. 조종기를 USB 데이터 케이블로 PC에 직접 연결합니다.
4. tools/start-tsd-device-bridge.bat를 실행합니다.
5. TSD Mission Planner에서 연결 확인을 누릅니다.
6. DJI Fly에서 테스트용 웨이포인트 임무를 먼저 저장합니다.
7. 인식된 KMZ 중 교체할 임무를 직접 선택합니다.
8. 기존 임무 백업은 안전을 위해 필수이며 해제할 수 없습니다.
9. DJI Fly에서 임무를 다시 열어 경로·고도·속도·방향을 확인합니다.

MTP 저장소가 Windows에서 노출되지 않거나 조종기 펌웨어가 접근을 제한하면 전송이 실패할 수 있습니다. ADB는 MTP가 불가능할 때의 선택적 보조 경로이며, Android Platform-Tools 설치와 사용자의 USB 디버깅 승인이 모두 있어야 동작합니다. 지원하지 않는 저장소 제한을 우회하지 않습니다.

### Bridge API

- GET /api/v1/status: Windows MTP 우선 탐색 및 ADB 보조 연결 기기 확인
- GET /api/v1/missions?device_id=...&platform=dji-fly: DJI Fly waypoint 폴더에서 KMZ 목록 조회
- POST /api/v1/transfer: 선택한 기존 KMZ 백업 후 파일 교체 및 원격 파일 크기 확인

브리지는 127.0.0.1:17384에만 바인딩합니다. MTP 방식은 DJI Fly waypoint 디렉터리에서 조회된 KMZ만 선택할 수 있으며, 교체 전에 로컬 백업을 만들고 기존 파일을 조종기 내부 백업 이름으로 보존합니다. 파일 전송 후 크기를 확인하지만, DJI Fly에서 임무를 열어 내용 확인을 별도로 해야 합니다. 기체의 자동 실행 명령은 전송하지 않습니다.

## 모델 프로파일 원칙

mission-planner/aircraft-profiles.json은 제조사·Litchi 공개 지원 목록과 DJI WPML 공개 enum을 분리해 보관합니다.

- vendor-listed: Litchi Hub의 DJI Fly 내보내기 대상 목록
- beta-listed: Litchi Pilot Beta 지원 목록
- legacy-listed: Litchi for DJI Drones 레거시 목록
- wpml-enum-confirmed: 공개 DJI WPML 공통 요소 문서에서 기체·payload enum과 해당 어댑터 대상 기종을 확인
- wpml-enum-confirmed-payload-needed: 기체 enum은 확인됐으며 M300/M350 등은 실제 탑재 카메라 선택이 필요
- wpml-enum-documented-adapter-pending: DJI 공식 제품 지원표에서 enum은 확인했지만 WPML 공통 요소 문서의 지원 기종 범위와 대조가 끝나지 않아 파일 출력 잠금
- wpml-model-enum-needed: 지원 목록에는 있으나 공식 enum 값 확인이 끝나지 않음
- sitl-only: Betaflight SITL 전용

DJI Fly 소비자용 프로파일의 droneEnumValue=68은 공개된 Mini 4 Pro 샘플을 바탕으로 한 초기 프로파일입니다. **각 기체의 DJI Fly가 만든 원본 더미 KMZ와 대조하기 전까지 모델별 확정값으로 간주하지 않습니다.**

M300/M350은 탑재 카메라에 따라 payload enum이 달라지므로 H20/H20T/H20N/H30/H30T 중 실제 장착 카메라를 선택해야 합니다. M300/M350의 짐벌 위치는 0(전방 좌측), 1(전방 우측), 2(상부) 중 선택합니다. 촬영 렌즈가 프로파일에 확인되지 않은 경우 사진 액션은 차단합니다.

M3M은 공식 WPML 공통 요소 문서의 drone enum 77/sub-enum 2, payload enum 68을 반영했습니다. M3D/M3TD도 91/0·1 및 payload 80/81을 반영했습니다.

Matrice 4E/4T/4D/4TD, Matrice 5TD, Matrice 400, M3TA는 DJI 공식 제품 지원표에서 기체·카메라 enum을 확인했으나, WPML 공통 요소 문서의 실제 미션 지원 기종과 완전히 대조되지 않았습니다. 이 모델들은 프로파일에는 포함하되 `wpml-enum-documented-adapter-pending` 상태로 두고 KMZ 출력을 잠급니다. enum이 존재한다는 사실만으로 Pilot 2 WPML 임무 호환을 확정하지 않습니다.

## 2026-12-01 정밀검증 보완

### DJI WPML 고도 기준

- DJI KMZ 생성에는 이륙지점의 **WGS84 타원체고** 입력이 필요합니다.
- 웨이포인트의 상대고도는 이륙 타원체고에 더해 `wpml:ellipsoidHeight`로 기록하고, `wpml:height`에는 상대고도를 기록합니다.
- `wpml:globalRTHHeight`, `wpml:globalHeight`, 템플릿 웨이포인트의 `wpml:waypointSpeed`를 생성합니다.
- Enterprise WPML은 `wpml:payloadInfo`와 `wpml:payloadParam`을 함께 기록하고, `wpml:imageFormat`으로 촬영 렌즈 형식을 지정합니다. 프로파일에 렌즈 형식이 없으면 출력을 중단합니다.
- 복귀고도 기본값은 60 m, 안전 이륙고도 기본값은 20 m입니다. 현장 장애물·법적 제한·기체 설정에 맞춰 사용자가 조정해야 합니다.
- 타원체고를 모르면 지도 표고나 EGM96 고도를 임의로 입력하지 않습니다. 타원체고가 없으면 DJI KMZ 생성을 중단합니다.

### DJI Fly 소비자 기체 전송 잠금

- Litchi Hub 공개 지원 목록에 기재된 DJI Fly 기체 10종은 기체 지원 목록으로 등록되어 있습니다.
- 현재 공통 `droneEnumValue=68`은 Mini 4 Pro 샘플 기반 초기값이며, 모델별 DJI Fly 원본 KMZ와 대조되지 않았습니다.
- 따라서 10개 프로파일 모두 `kmzTemplateVerified=false`로 기록하고, TSD 생성 KMZ의 조종기 직접 전송을 차단합니다.
- KMZ 초안 생성은 시험용으로만 허용하며, RC 2 / RC Pro / DJI Fly에서 실제 열림과 경로 일치 확인 전까지 비행 파일로 승인하지 않습니다.
- 사용자가 Air 3 + RC 2에서 Litchi Hub 파일 수동 업로드에 성공한 사실은 TSD 생성 KMZ의 호환성 검증으로 간주하지 않습니다.

### 자동검증 확대

- DJI Fly 후보 출력은 제공된 두 소비자용 KMZ의 공통 구조를 참고해 `template.kml`에 기본정보만, `waylines.wpml`에 경로를 기록합니다. 기체별 원본 출처 및 실제 조종기 수락은 미확인 상태이며 전송 잠금을 유지합니다.
- 생성된 STORE ZIP의 로컬 헤더, 중앙 디렉터리, 종료 레코드, 파일별 CRC32, 크기 및 오프셋을 독립 검증합니다. 데이터 변조와 중앙 디렉터리 오프셋 오류를 검출하는 음성 시험을 포함합니다. DJI Fly 다운로드 및 전송 후보 파일에는 브라우저 내장 CompressionStream의 raw DEFLATE(방식 8)를 사용합니다. 독립 Node zlib 복원, CRC32 및 중앙 디렉터리 검증을 실시하며 Enterprise는 STORE 방식을 유지합니다. 미지원 브라우저에서 압축 오류가 나면 출력하지 않습니다. 조종기 실기 호환성은 별도 검증 대상이며 기존 직접 전송 잠금은 유지합니다.

- `tests/mission-planner-runtime.test.cjs`에서 실제 페이지 내 생성 함수를 실행해 KMZ ZIP 내부 파일, WPML 필수 필드, XML 태그 균형, 고도 입력 차단, Enterprise enum 차단, QGC 펌웨어 형식 및 속도 변경 명령을 확인합니다.
- GitHub Actions는 기존 Python / JavaScript 문법 검사와 Windows PowerShell 구문 검사에 더해 Node 런타임 형식 검증을 실행합니다.
- 이 자동검증은 파일 구조 검증이며 DJI Pilot 2 / DJI Fly 조종기 수락 또는 실제 비행 검증을 대체하지 않습니다.

## 영역 맵핑 엔진

- 지도에서 3~100개 경계점을 클릭해 단순 다각형 영역을 지정하고 영역 내부의 평행 촬영 라인을 생성합니다.
- 횡중복률 기본값 80%, 종중복률 기본값 70%이며 실제 카메라의 지상 촬영 폭·길이 입력값으로 라인 간격과 촬영 지점을 계산합니다.
- 오목 다각형의 라인 사이 이동은 직접 연결의 영역 내부 여부를 검사하고, 불가하면 유효한 두 경계 우회 후보 중 짧은 경로를 선택합니다. 전역 최단 경로나 장애물 회피를 보장하지 않습니다. 자기 교차 다각형은 거부합니다.
- 풍향은 바람이 불어오는 방향(0~359°), 풍속은 m/s로 입력합니다. 풍향 정렬 선택 시 비행 라인을 바람 방향에 맞추고, 각 구간의 지상속도와 횡풍 성분을 단순 벡터 모델로 추정합니다. 돌풍·지형풍·기체별 실제 바람 한계는 모델링하지 않습니다.
- 비행시간은 생성된 경로와 출발지까지의 직선 복귀거리 및 Air 3 촬영점별 1초 정지를 포함한 단순 추정이며 이륙·상승·착륙·기타 대기·장애물 회피·지형추종 기동은 포함하지 않습니다. 풍향·풍속은 일정한 바람 벡터로 단순 반영하며 돌풍과 실제 기체의 바람 보정 성능은 모델링하지 않습니다.
- 배터리 사용 한도는 입력한 실제 기준 비행 가능 시간의 60%로 고정합니다. 기준시간 미입력 또는 한도 초과 시 QGC/DJI 비행 파일 내보내기를 잠급니다.
- 전체 웨이포인트 상한은 200개입니다. 초과하면 경로를 생성하지 않습니다.
- 영역 맵핑의 검증은 직선 연결 기준입니다. 생성 시 직선 모드로 전환하며, 이후 곡선 모드 변경은 기존 검증을 무효화합니다. 일반 수동 경로의 곡선 모드는 유지합니다.
- 저장된 프로젝트의 배터리·경로 판정은 과거 기록으로만 복원합니다. 불러온 영역 맵핑 프로젝트는 경로를 다시 생성하기 전까지 QGC/DJI 임무 파일 출력 및 직접 전송을 잠급니다.
- DJI Air 3는 네이티브 격자 미션으로 표시하지 않고 웨이포인트 전용 경로로 생성합니다. 2초 이동거리를 기준으로 지점 간격을 산출하며, 요청한 종중복률을 만족하지 못하면 생성을 중단합니다. DJI Fly KMZ의 모델별 원본 대조와 실제 촬영은 별도 미검증입니다.
- 촬영 지상 폭·길이는 자동 추측하지 않습니다. 직접 입력하거나 수평·수직 화각과 AGL로 계산할 수 있습니다: 폭/길이 = 2 × AGL × tan(FOV/2).
- 비행 상대고도와 촬영 AGL은 별도 필드입니다. 화각 계산은 카메라가 수직을 향하고 지면이 평탄하다는 가정이며 산지의 지형고도 변화·짐벌 경사·지형추종은 반영하지 않습니다.
- Air 3의 2초는 카메라의 전역 인터벌 설정 명령이 아니라, 설정 속도와 풍향 성분으로 계산한 웨이포인트 간격의 기준입니다. 촬영 지점에 촬영 액션과 1초 정지를 넣습니다. 실제 촬영 주기가 2초로 고정된다는 의미가 아니며 DJI Fly 실제 수락·촬영 검증 전에는 초안입니다.
- 생성 경로의 첫 지점은 출발 표시, 마지막 지점은 종료 표시로 구분합니다. 프로젝트 JSON과 GeoJSON/KML에 영역 경계를 함께 저장합니다.

## 미완료 / 미검증

- DJI RC / RC 2 / RC Pro의 실제 MTP 연결 및 앱 저장소 접근
- MTP 파일 교체 후 DJI Fly 임무 목록에서 실제로 인식되는지 확인
- Windows Shell COM의 MTP 파일 복사·이름 변경 동작을 각 조종기에서 실물 검증
- DJI Fly 모델별 KMZ 수락 및 실제 조종기에서의 경로 일치
- DJI Pilot 2 MSDK V5 플러그인 설치·임무 업로드·상태 모니터링
- QGC MAVLink 직접 업로드 어댑터
- PX4에서 spline/곡선 미션 명령의 실제 지원 여부와 펌웨어별 동작
- PX4 카메라 촬영 명령 변환은 미검증이므로 현재 차단
- Betaflight Flight Plan 변환 및 SITL 연결
- 지형 추종, 공역·장애물 자동 검사, 지오펜스 검증
- 실제 기체 비행 검증

QGC .plan 및 DJI KMZ 파일 생성은 현재 **초안 생성**입니다. 조종기에서 읽힘을 확인한 것과 실제 비행 검증은 별도 상태로 관리합니다. 현재 화면은 자동 이륙 또는 미션 실행을 호출하지 않습니다.

## 공식 및 공개 참고 자료

- [Litchi Hub supported drone models](https://forum.flylitchi.com/t/supported-drone-models/27)
- [Litchi Hub → DJI Fly KMZ workflow](https://forum.flylitchi.com/t/guide-how-to-use-litchi-hub-with-dji-fly/24332)
- [DJI WPML overview](https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/overview.html)
- [DJI WPML template.kml](https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/template-kml.html)
- [DJI WPML waylines.wpml](https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/waylines-wpml.html)
- [QGroundControl Plan View](https://docs.qgroundcontrol.com/Stable_V5.1/en/qgc-user-guide/plan_view/plan_view.html)
- [Android Platform-Tools](https://developer.android.com/tools/releases/platform-tools)

## 2026-12-01 실제 브라우저 검증 증빙

- [Actions #3](https://github.com/LWHFPV/TSD-FPV/actions/runs/46559127598): Chromium 143.0.7499.4, Firefox 144.0.2, WebKit 26.0, 각각 1440×900 및 390×844에서 실제 UI KMZ 다운로드와 DEFLATE/CRC/XML 검증 통과. 각 사례 120개 지점, 119개 촬영점, 358개 액션. 압축 기능 강제 제거 시 출력 차단 및 전송 잠금 유지 통과.
- [Actions #177](https://github.com/LWHFPV/TSD-FPV/actions/runs/46559127586): 런타임 시험 43/43 통과.
- 이후 브라우저 CI는 성공한 다운로드를 PREVIEW-ONLY-KMZ 아티팩트로 보존하도록 구성합니다. manifest.json의 SHA256과 검증 checkout을 대조할 수 있습니다. 아티팩트 생성 여부는 해당 실행의 완료 증빙으로 별도 확인합니다.
- 시험 파일은 합성 좌표 및 미검증 타원체고를 사용하므로 비행 금지입니다. 기체를 연결하지 않은 상태에서 조종기 파일 인식 및 미리보기만 확인합니다. 기존 임무를 보존하고 실제 운용 파일과 분리합니다.
- RC2 실제 수락, 기체별 enum, 모바일 실물 Safari/Chrome, 외부 지도 타일, 실제 비행은 미검증입니다. 직접 전송 잠금과 운영 배포 보류를 유지합니다.

### 브리지 0.2.2 — ADB 보조 연결 검증

- MTP 우선, 사용자 승인 ADB 보조 원칙 유지. 실제 기기 파일 쓰기 잠금 유지.
- ADB 조회는 DJI Fly waypoint 루트의 2단계 안전한 ASCII KMZ 경로만 허용하며 백업 이름과 다른 형태는 제외. 실제 기기 경로 변형에 따른 호환성은 별도 확인 필요.
- 독립 로컬 복사본의 양수 크기와 SHA256 비교 함수를 도입. 같은 크기의 변조 및 불완전 복사 검출 시험 추가.
- 미승인 개발판에는 ADB push 호출을 두지 않음. 실제 원격 파일 쓰기 및 읽기 복원, 원상복구 트랜잭션은 별도 승인·실물 검증 대상.
- [Windows MTP #9](https://github.com/LWHFPV/TSD-FPV/actions/runs/46576302029), [런타임 #211](https://github.com/LWHFPV/TSD-FPV/actions/runs/46576302832), [브라우저 #34](https://github.com/LWHFPV/TSD-FPV/actions/runs/46576302044) 성공은 이전 검증판의 기록임. 신규 ADB 시험은 최신 CI로 별도 판정.

### 8-16 설계 패스 통계 종합검증 (2026-12-01)

- 검증 기준 커밋: `ebe49db20497f0159b37d17cdf961901468b6b8c`. [브라우저 #243](https://github.com/LWHFPV/TSD-FPV/actions/runs/46654248749), [#244](https://github.com/LWHFPV/TSD-FPV/actions/runs/46654256392), [MVP #385](https://github.com/LWHFPV/TSD-FPV/actions/runs/46654256273), [MTP #120](https://github.com/LWHFPV/TSD-FPV/actions/runs/46654256504) 모두 성공.
- Python 27/27, Node 58/58, MTP PASS 로그 8건, Chromium/Firefox/WebKit 각각 PASS 로그 56건, 증빙 작업 PASS 로그 8건. 동일 커밋의 중복 실행은 시험 개수로 중복 합산하지 않음.
- 검토용 패스 기준선, 패스 내부/패스 간 연결, 경계 교차점 사이 구간 검사, 선택 필터, 설정 변경 시 기존 통계 삭제를 검증함.
- 다중 패스 시간 추정은 순항속도를 대기속도로 가정하고 일정 풍향·풍속의 벡터 보정, 사용자가 입력한 상승률·하강률·방향 변경 추가시간, 첫 기준선 시작점을 가상의 이륙·복귀점으로 적용함. 기존 단일 기준 경로 통계와 별도이며 실제 기체 비행시간이 아님.
- 검토용 촬영 수는 기준선별 시작·종료점을 포함하는 거리 간격 모델이며, 실제 촬영 성능 및 경사 촬영 중첩을 검증한 것이 아님. 사용자 입력 촬영 정지시간을 합산하고 기준 비행시간의 60%와 비교함. 실제 배터리 소모율 또는 잔량 예측이 아님.
- 실제 브라우저의 PC/모바일 크기 에뮬레이션에서 생성한 6개 PREVIEW_ONLY KMZ의 SHA256, ZIP CRC, raw DEFLATE 및 정규화 XML 동등성, 읽기 전용 검토 ZIP의 무결성 검증 통과. [#244 증빙 패키지 목록](https://github.com/LWHFPV/TSD-FPV/actions/runs/46654256392#artifacts).
- 8-16의 7개 세부 공정 자동검증 완료. 다중 패스의 실행용 임무 출력, 직접 전송, 실제 조종기 수락, 실제 모바일 기기, 실시간 지형/장애물, 실제 비행/촬영 및 배터리 방전은 승인되지 않았으며 운영 배포 보류.

### 8-17-02-07 / 8-17-03 / 8-17-04 통합 검토 (2026-12-01)

- 고도 소프트웨어 기준 커밋 `cb695f15e1b237a9d10d61b1592989a69ba4a1a5`: Python 27/27, Node 61/61, [브라우저 #255](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664205504) 각 엔진 PASS 로그 58건, 증빙 PASS 8건, [MVP #396](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664205591)·[#397](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664219493)·[MTP #126](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664218629) 성공. 별도 [#256](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664219499) WebKit 설치 실패는 fonts-ipafont-gothic 패키지 다운로드 연결 시간 초과이며 시험 실패와 구분한다.
- ATL/AGL/DEM 기준 추정 AMSL은 합성 DEM으로 검증. HOME AMSL은 QGC/MP 공통 확인 입력. 지오이드 H=h−N은 사용자 입력에 의한 검토 산술만 검증하며 실제 EGM96 모델값, DEM 수직 기준, 실제 지형 정확도 및 실물 WebGL은 미검증.
- 촬영 변환 범위: Air 3 맵핑 후보는 첫 이륙점 미촬영·촬영점 1초 정지·2초 이동거리 기반 간격(실제 카메라 인터벌 아님), Pilot 2는 확인된 페이로드 렌즈 프로파일의 takePhoto 초안, ArduPilot은 203 명령 초안. PX4 사진 촬영, 장치 제어 및 다중 패스 실행 파일은 차단. 자동 임무 분할 미구현: 200개 초과는 생성 거부하고 사용자가 별도 영역/프로젝트로 검토해야 함. 이 제한을 완화하거나 임의로 분할하지 않는다.
- 수동 운용 호환성: [#255 읽기 전용 검토 패키지](https://github.com/LWHFPV/TSD-FPV/actions/runs/46664205504/artifacts/15494959178)는 CI에서 압축·해시·쓰기 잠금 검증 성공. 실제 RC2 파일 인식은 미검증. 이번 후속 변경에서는 사용자가 내려받는 DJI 초안 파일의 이름 끝에 -PREVIEW를 추가해 운용 파일과 혼동하지 않도록 한다. XML 내용 및 전송 권한은 변경하지 않는다. 신규 파일명 시험 결과는 후속 CI에서 별도로 판정한다.

### 8-18 공중 경로 검토 (2026-12-02)
- 기존 공중 경로 custom layer를 보완하여 지면 투영/계획 고도/위험 구간/수직선/선택 WP를 구분. 고도만 변경하면 동일 좌표의 DEM 표본을 재사용하고, 위치나 경로가 바뀌면 재조회. 고도 프로필 선택 및 상세값 연동.
- 검증 기준 `eeb9b19e367bcb275602e9016605ff8533dc99f3`: [#263](https://github.com/LWHFPV/TSD-FPV/actions/runs/46672508241)·[#264](https://github.com/LWHFPV/TSD-FPV/actions/runs/46672520060) 성공, 각 브라우저 60 PASS 로그 및 증빙 8 PASS. 기록형 GL 어댑터에서 투영 행렬 제한, 선택/고도 변경, 오류 격리, 자원 해제 확인. 실제 지도 GPU 출력으로 산정하지 않음.
- 후속 8-18-10~12: WebGL2 독립 VAO 및 기존 GL 바인딩 복원, Chromium 소프트웨어 WebGL2 셰이더/픽셀 검증 추가. 결과는 신규 CI에서 판정. 실제 MapLibre 외부 지도 및 DEM·실물 모바일 검증은 여전히 보류. 운영 배포 및 조종기 쓰기 미승인.

### 8-19 분할 검토 통합 회귀검증 (2026-12-02)
- 검증 기준 커밋 `9a6b95aba887c43fa8546f7d21ac3778c12f9e2c`: [MVP](https://github.com/LWHFPV/TSD-FPV/actions/runs/46806858823), [브라우저](https://github.com/LWHFPV/TSD-FPV/actions/runs/46806858836), [MTP](https://github.com/LWHFPV/TSD-FPV/actions/runs/46806858893) 모두 성공. 세부 로그 Python 27/27, Node 67/67; Chromium PASS 로그 65건, Firefox 63건, WebKit 63건, 증빙 8건, Windows MTP 8건. PASS 로그 수는 독립 시험 수로 합산하지 않는다.
- 2~4000개 참조 지점, 200개 경계 및 공유 경계 중복 집계 방지, 4001개 거부, 불가능한 역풍/측풍 조건의 시간 미확인, 3개 브라우저의 1440×900 및 390×844에서 설정/기체 변경 시 결과 무효화 및 다운로드·전송 차단 통과.
- 8-19-01~09의 분할 검토 범위 자동 회귀검증 완료. 2D 단일 패스 참조 구간만 검토하며 구간별 실제 이륙/복귀/착륙/지형/공역/배터리 검증은 미완료. 기존 바람 보정은 단순 진행방향 성분 모델이며 측풍 보상에 따른 지상속도 감소를 완전한 벡터 모델로 반영하지 않음. 분할 실행 파일 생성 및 자동 실행 미구현, 기존 200개 KMZ 한도와 전송 잠금 유지. 실제 모바일 기기, 조종기, 비행 및 운영 배포는 검증/승인 범위 밖.

### 8-20 분할 운용시간 모델 통합검증 (2026-12-02)
- 검증 기준 커밋 `63a82738fb04616fa1406592fb018cce4e57e979`: [MVP](https://github.com/LWHFPV/TSD-FPV/actions/runs/46809953732), [브라우저](https://github.com/LWHFPV/TSD-FPV/actions/runs/46809953708), [MTP](https://github.com/LWHFPV/TSD-FPV/actions/runs/46809953638) 모두 성공. Python 27/27, Node 68/68, Chromium PASS 로그 65건, Firefox/WebKit 각각 63건, 증빙 8건, Windows MTP 8건. 로그 개수를 독립 시험 수로 합산하지 않는다.
- 분할 검토에만 일정 바람 벡터 보정, 가상 HOME 직선 왕복, 계획 ATL 기반 상승/하강 및 방향 변화 추가시간, 기준시간 60% 대비 여유시간 계산을 적용했다. 대기속도 5 m/s, 순수 측풍 3 m/s에서 지상속도 4 m/s 및 왕복 계산, 상승/하강/선회시간 합산, 초과/미확인 판정 자동시험 통과. 상승률/하강률/선회시간 미입력 또는 오류 시 전체 시간 및 시간한도 비교 미확인.
- 세 브라우저 PC 1440×900 및 모바일 에뮬레이션 390×844에서 입력 변경/삭제, 기존 200개 제한과 다운로드/전송 잠금, 설정 및 모델 변경에 따른 검토 무효화 검증 통과. 기존 실행용 경로 생성에는 벡터 모델을 적용하지 않았으며 촬영 위치 및 기존 KMZ 변환은 변경하지 않았다.
- 8-20-01~06 소프트웨어 자동검증 완료. 실제 HOME, 지형/장애물/공역을 고려한 왕복, 기체별 상승/하강 및 선회 모델, 돌풍, 배터리 방전, 실제 조종기와 비행은 미검증. 60%는 기준시간 비교일 뿐 안전 보증이 아니다. 실행용 분할 파일 미구현 및 직접 전송 잠금 유지. 운영 배포 보류.
