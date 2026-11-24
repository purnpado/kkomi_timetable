-- Proxmox 공용 MariaDB 11.4 (192.168.100.110:3306) 전용 DB 및 최소 권한 계정 생성
-- 주의: 타 프로젝트 DB(sky_bentobox 등)에는 일체 접근하지 않으며 kkomi_timetable_db 전용 권한만 부여합니다.

CREATE DATABASE IF NOT EXISTS `kkomi_timetable_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- 아래 '강력한_비밀번호_입력'을 실제 비밀번호로 변경해 실행하세요.
CREATE USER IF NOT EXISTS 'kkomi_timetable_user'@'%' IDENTIFIED BY '강력한_비밀번호_입력';
GRANT ALL PRIVILEGES ON `kkomi_timetable_db`.* TO 'kkomi_timetable_user'@'%';
FLUSH PRIVILEGES;
