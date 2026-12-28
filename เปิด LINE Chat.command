#!/bin/bash
cd "$(dirname "$0")" && /bin/bash "./launch-line-chat.sh"
status=$?
if [ $status -ne 0 ]; then
  echo "เปิด LINE ไม่สำเร็จ กรุณาแจ้งพี่"
  read -r -p "กด Enter เพื่อปิดหน้าต่างนี้" _
  exit $status
fi
exit 0
