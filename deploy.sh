#!/usr/bin/expect -f
# Minecraft TEE — EigenCompute deploy script
# Usage: expect deploy.sh [version]

set version [lindex $argv 0]
if {$version eq ""} { set version "v1.0.0" }

set app_id "0xNEW_APP_ID_HERE"
set image   "zeeshan8281/minecraft-tee:$version"
set timeout 600

send_user "\n=== Deploying $image to EigenCompute ===\n\n"

spawn ecloud compute app upgrade $app_id \
  --image-ref $image \
  --env-file .env.production \
  --log-visibility public \
  --instance-type g1-standard-8t \
  --resource-usage-monitoring enable

expect "Build from verifiable source?"
send "N\r"

expect "Choose deployment method:"
sleep 0.3
send "\033\[B"
sleep 0.3
send "\r"

expect {
    "Transaction sent:" {
        send_user "\n=== SUCCESS: Transaction sent! ===\n"
        expect eof
    }
    "Execution reverted" {
        send_user "\n=== FAILED: Contract reverted ===\n"
        expect eof
        exit 1
    }
    "navigate" {
        sleep 0.3
        send "\r"
        exp_continue
    }
    timeout {
        send_user "\n=== TIMEOUT ===\n"
        exit 1
    }
}
