def is_prime(n):
    """Check if a number is prime."""
    if n <= 1:
        return False
    if n == 2:
        return True
    if n % 2 == 0:
        return False
    for i in range(3, int(n**0.5) + 1, 2):
        if n % i == 0:
            return False
    return True

def find_first_n_primes(n):
    """Find the first n prime numbers."""
    primes = []
    num = 2
    while len(primes) < n:
        if is_prime(num):
            primes.append(num)
        num += 1
    return primes

# Find the first 100 prime numbers
first_100_primes = find_first_n_primes(100)

# Compute the sum
sum_of_primes = sum(first_100_primes)

# Save the result to a file
with open('prime_sum_result.txt', 'w') as f:
    f.write(f"Sum of the first 100 prime numbers: {sum_of_primes}\n")
    f.write(f"First 100 prime numbers: {first_100_primes}\n")
    f.write(f"Count: {len(first_100_primes)}\n")

print(f"Sum of the first 100 prime numbers: {sum_of_primes}")
print(f"First 100 prime numbers have been saved to 'prime_sum_result.txt'")